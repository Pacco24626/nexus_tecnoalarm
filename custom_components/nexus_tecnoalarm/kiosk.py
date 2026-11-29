"""Sveglia i kiosk (tablet/iPad a muro) dallo screensaver quando parte il tempo di
ingresso e la scheda apre da sola il tastierino di disinserimento.

Stesso meccanismo del videocitofono (integrazione nexus_videocitofono): all'inizio del
tempo di ingresso manda ai servizi notify.mobile_app_* scelti il solo message
"kiosk_hide_screensaver" (nessun title/data). La Companion iOS in modalita' kiosk toglie lo
screensaver e mostra la plancia con il tastierino. Consegna LOCALE (funziona col cloud
spento); anti-raffica: una sola sveglia per ingresso.

Il tempo di ingresso = un programma (alarm_control_panel) che passa a `pending`, ma SOLO
quando il gateway distingue l'ingresso dall'uscita (>= GATEWAY_INGRESSO): prima di quella
`pending` era il tempo d'USCITA, e svegliare i tablet mentre esci di casa sarebbe sbagliato.
E' lo stesso gate per cui il tastierino automatico della scheda compare solo da quella
versione (vedi mappa.py e la card). Si sveglia solo se il tastierino automatico e' acceso:
senza, non comparirebbe nulla da mostrare.
"""

from __future__ import annotations

import logging
import re

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event

from .const import (
    CONF_KIOSK_TARGETS,
    CONF_TASTIERINO_PREALLARME,
    DEFAULT_TASTIERINO_PREALLARME,
    IDENTIFICATIVO_GATEWAY,
    KIOSK_DEBOUNCE_SEC,
    KIOSK_HIDE_MESSAGE,
)
from .mappa import GATEWAY_INGRESSO, almeno_versione

_LOGGER = logging.getLogger(__name__)

# I programmi della centrale pubblicati dal gateway via MQTT: alarm_control_panel con
# unique_id tec_p_<n>_v30. Il tempo di ingresso e' uno di questi che va a `pending`.
_SCHEMA_PROGRAMMA = re.compile(r"^tec_p_\d+_v\d+$")

# Lo stato HA di un alarm_control_panel durante il tempo di ingresso.
STATO_INGRESSO = "pending"


class KioskWaker:
    """Sveglia i kiosk quando un programma entra nel tempo di ingresso."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self._unsub_stati: CALLBACK_TYPE | None = None
        self._unsub_registro: CALLBACK_TYPE | None = None
        self._programmi: list[str] = []
        self._last_kiosk: float | None = None  # ultima sveglia (monotonic), anti-raffica

    def _opt(self, key: str, default):
        """Legge un'opzione (options prevale su data, poi default)."""
        if key in self.entry.options:
            return self.entry.options[key]
        return self.entry.data.get(key, default)

    @callback
    def async_start(self) -> None:
        self._aggiorna_programmi()
        # I programmi nascono e cambiano via MQTT discovery anche dopo l'avvio: si
        # riaggancia l'ascolto quando il registro entita' cambia.
        self._unsub_registro = self.hass.bus.async_listen(
            er.EVENT_ENTITY_REGISTRY_UPDATED, self._su_registro
        )

    @callback
    def async_stop(self) -> None:
        if self._unsub_stati is not None:
            self._unsub_stati()
            self._unsub_stati = None
        if self._unsub_registro is not None:
            self._unsub_registro()
            self._unsub_registro = None

    @callback
    def _su_registro(self, event: Event) -> None:
        # Solo i cambi che riguardano un alarm_control_panel: evita di riagganciare a
        # ogni evento del registro.
        entita = event.data.get("entity_id") or ""
        if entita and not entita.startswith("alarm_control_panel."):
            return
        self._aggiorna_programmi()

    @callback
    def _aggiorna_programmi(self) -> None:
        registro = er.async_get(self.hass)
        programmi = sorted(
            voce.entity_id
            for voce in registro.entities.values()
            if voce.domain == "alarm_control_panel"
            and voce.platform == "mqtt"
            and _SCHEMA_PROGRAMMA.match(voce.unique_id or "")
        )
        if programmi == self._programmi:
            return
        self._programmi = programmi
        if self._unsub_stati is not None:
            self._unsub_stati()
            self._unsub_stati = None
        if programmi:
            self._unsub_stati = async_track_state_change_event(
                self.hass, programmi, self._su_stato
            )

    @property
    def _versione_gateway(self) -> str | None:
        """La sw_version del dispositivo del gateway, come in allarme.py (read-only)."""
        registro = dr.async_get(self.hass)
        cerca = getattr(registro, "async_get_devices", None)
        if cerca is None:
            dispositivo = registro.async_get_device(identifiers={IDENTIFICATIVO_GATEWAY})
        else:
            dispositivo = next(iter(cerca(identifiers={IDENTIFICATIVO_GATEWAY})), None)
        return getattr(dispositivo, "sw_version", None)

    async def _su_stato(self, event: Event) -> None:
        new = event.data.get("new_state")
        old = event.data.get("old_state")
        if new is None:
            return
        # Solo sul FRONTE verso il tempo di ingresso: una volta per ingresso, non a ogni
        # aggiornamento di attributo mentre e' gia' in `pending`.
        if not (new.state == STATO_INGRESSO and (old is None or old.state != STATO_INGRESSO)):
            return
        # Il tastierino automatico deve essere acceso (altrimenti non comparirebbe nulla da
        # mostrare) e il gateway deve distinguere l'ingresso dall'uscita: prima della
        # GATEWAY_INGRESSO `pending` e' il tempo d'USCITA e svegliare i tablet mentre esci
        # sarebbe sbagliato.
        if not self._opt(CONF_TASTIERINO_PREALLARME, DEFAULT_TASTIERINO_PREALLARME):
            return
        if not almeno_versione(self._versione_gateway, GATEWAY_INGRESSO):
            return
        targets = self._opt(CONF_KIOSK_TARGETS, [])
        if not targets:
            return
        # Anti-raffica: una sola sveglia per ingresso (piu' programmi che entrano insieme,
        # o rimbalzi di stato). Lo screensaver e' gia' via dopo la prima.
        now = self.hass.loop.time()
        if self._last_kiosk is not None and (now - self._last_kiosk) < KIOSK_DEBOUNCE_SEC:
            return
        self._last_kiosk = now
        for svc in targets:
            await self._sveglia(svc)

    async def _sveglia(self, service: str) -> None:
        service = str(service or "").split(".")[-1]  # accetta "notify.x" o "x"
        if not service:
            return
        try:
            await self.hass.services.async_call(
                "notify", service, {"message": KIOSK_HIDE_MESSAGE}, blocking=False
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning(
                "Nexus Tecnoalarm: sveglia kiosk notify.%s fallita: %s", service, err
            )
