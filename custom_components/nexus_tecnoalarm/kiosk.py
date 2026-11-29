"""All'inizio del tempo di ingresso: sveglia i kiosk dallo screensaver e, su richiesta,
manda ai dispositivi scelti una notifica con suono ("c'e' l'antifurto acceso").

Due azioni distinte sullo STESSO fronte (un programma alarm_control_panel che passa a
`pending`), ma con liste e scopi separati:

- SVEGLIA KIOSK (`kiosk_targets`): message "kiosk_hide_screensaver" ai tablet a muro, cosi'
  il tastierino automatico della scheda si vede senza toccare lo schermo. Solo se il
  tastierino automatico e' acceso (senza, non comparirebbe nulla da mostrare).
- AVVISO SONORO (`entry_notify_targets`): una notifica con suono (iOS critica di default,
  Android canale "Tempo di ingresso") che avvisa chi entra che l'antifurto e' inserito. Il
  suono esce sul dispositivo scelto (il tablet a muro vicino alla porta). Indipendente dal
  tastierino automatico. Si cancella al disinserimento; a un allarme vero (`triggered`) la
  si lascia.

Entrambe solo quando il gateway distingue l'ingresso dall'uscita (>= GATEWAY_INGRESSO):
prima `pending` era il tempo d'USCITA. Consegna LOCALE (funziona col cloud spento); una
sola volta per tempo di ingresso (anti-raffica).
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
    CONF_ENTRY_IOS_CRITICAL,
    CONF_ENTRY_IOS_SOUND,
    CONF_ENTRY_IOS_VOLUME,
    CONF_ENTRY_NOTIFY_TARGETS,
    CONF_KIOSK_TARGETS,
    CONF_TASTIERINO_PREALLARME,
    DEFAULT_ENTRY_IOS_CRITICAL,
    DEFAULT_ENTRY_IOS_SOUND,
    DEFAULT_ENTRY_IOS_VOLUME,
    DEFAULT_TASTIERINO_PREALLARME,
    ENTRY_NOTIFY_CHANNEL,
    ENTRY_NOTIFY_MESSAGE,
    ENTRY_NOTIFY_TAG,
    ENTRY_NOTIFY_TITLE,
    IDENTIFICATIVO_GATEWAY,
    KIOSK_DEBOUNCE_SEC,
    KIOSK_HIDE_MESSAGE,
)
from .mappa import GATEWAY_INGRESSO, almeno_versione

_LOGGER = logging.getLogger(__name__)

# I programmi della centrale pubblicati dal gateway via MQTT: alarm_control_panel con
# unique_id tec_p_<n>_v30. Il tempo di ingresso e' uno di questi che va a `pending`.
_SCHEMA_PROGRAMMA = re.compile(r"^tec_p_\d+_v\d+$")

# Stati HA di un alarm_control_panel rilevanti qui.
STATO_INGRESSO = "pending"
STATO_ALLARME = "triggered"


class KioskWaker:
    """Sveglia i kiosk e avvisa col suono quando un programma entra nel tempo di ingresso."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self._unsub_stati: CALLBACK_TYPE | None = None
        self._unsub_registro: CALLBACK_TYPE | None = None
        self._programmi: list[str] = []
        self._last_entry: float | None = None  # ultimo inizio ingresso gestito, anti-raffica
        self._in_ingresso: set[str] = set()  # programmi ora in `pending` (sotto gate valido)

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
        entity = event.data.get("entity_id") or new.entity_id
        old_s = old.state if old is not None else None
        new_s = new.state

        # FRONTE verso il tempo di ingresso.
        if new_s == STATO_INGRESSO and old_s != STATO_INGRESSO:
            # Solo se il gateway distingue l'ingresso dall'uscita: prima della
            # GATEWAY_INGRESSO `pending` e' l'USCITA, non si sveglia e non si avvisa.
            if not almeno_versione(self._versione_gateway, GATEWAY_INGRESSO):
                return
            primo = not self._in_ingresso
            self._in_ingresso.add(entity)
            if primo:
                await self._inizio_ingresso()
            return

        # FRONTE da `pending` ad altro stato.
        if old_s == STATO_INGRESSO and new_s != STATO_INGRESSO:
            tracciato = entity in self._in_ingresso
            self._in_ingresso.discard(entity)
            # L'avviso sonoro si cancella su QUALUNQUE fine del tempo di ingresso (disinserito
            # o ri-armato a fine tempo su certi firmware), e solo quando nessun programma e'
            # piu' in ingresso. ECCEZIONI: a un allarme vero (`triggered`) la notifica si
            # LASCIA (scelta di Giovanni); su `unavailable`/`unknown` NON si cancella, perche'
            # un blip del collegamento non e' una fine dell'ingresso (al ritorno a `pending`
            # l'avviso e' gia' li', e l'anti-raffica evita il doppione).
            if (
                tracciato
                and new_s not in (STATO_ALLARME, "unavailable", "unknown")
                and not self._in_ingresso
            ):
                await self._cancella_avviso()

    async def _inizio_ingresso(self) -> None:
        # Anti-raffica: una sola volta per tempo di ingresso (rimbalzi di stato, o piu'
        # programmi che entrano insieme). Lo screensaver e' gia' via dopo la prima.
        now = self.hass.loop.time()
        if self._last_entry is not None and (now - self._last_entry) < KIOSK_DEBOUNCE_SEC:
            return
        self._last_entry = now

        # 1) Sveglia i kiosk: solo col tastierino automatico acceso (senza, niente da mostrare).
        if self._opt(CONF_TASTIERINO_PREALLARME, DEFAULT_TASTIERINO_PREALLARME):
            for svc in self._opt(CONF_KIOSK_TARGETS, []):
                await self._call_notify(svc, {"message": KIOSK_HIDE_MESSAGE})

        # 2) Avviso sonoro: indipendente dal tastierino, ai dispositivi scelti.
        for svc in self._opt(CONF_ENTRY_NOTIFY_TARGETS, []):
            await self._call_notify(svc, self._payload_avviso())

    async def _cancella_avviso(self) -> None:
        payload = {"message": "clear_notification", "data": {"tag": ENTRY_NOTIFY_TAG}}
        for svc in self._opt(CONF_ENTRY_NOTIFY_TARGETS, []):
            await self._call_notify(svc, payload)

    def _payload_avviso(self) -> dict:
        data: dict = {
            "tag": ENTRY_NOTIFY_TAG,
            "channel": ENTRY_NOTIFY_CHANNEL,  # Android: canale dedicato (suono scelto dall'utente)
            "importance": "high",
            "priority": "high",
            "ttl": 0,
            "notification_icon": "mdi:shield-home",
            "push": self._push_ios(),  # iOS: suono + notifica critica
        }
        return {"title": ENTRY_NOTIFY_TITLE, "message": ENTRY_NOTIFY_MESSAGE, "data": data}

    def _push_ios(self) -> dict:
        """Dict `push` per iOS: suono + notifica critica, dalle opzioni. `default` (o vuoto)
        = suono di sistema; `name` SEMPRE presente, altrimenti la critica rischia di restare
        MUTA (la doc Companion per gli avvisi critici usa sempre name, default "default")."""
        sound = str(self._opt(CONF_ENTRY_IOS_SOUND, DEFAULT_ENTRY_IOS_SOUND) or "").strip() or "default"
        if self._opt(CONF_ENTRY_IOS_CRITICAL, DEFAULT_ENTRY_IOS_CRITICAL):
            try:
                volume = float(self._opt(CONF_ENTRY_IOS_VOLUME, DEFAULT_ENTRY_IOS_VOLUME))
            except (TypeError, ValueError):
                volume = DEFAULT_ENTRY_IOS_VOLUME
            return {
                "interruption-level": "critical",
                "sound": {"name": sound, "critical": 1, "volume": max(0.0, min(1.0, volume))},
            }
        return {"interruption-level": "time-sensitive", "sound": sound}

    async def _call_notify(self, service: str, payload: dict) -> None:
        service = str(service or "").split(".")[-1]  # accetta "notify.x" o "x"
        if not service:
            return
        try:
            await self.hass.services.async_call("notify", service, payload, blocking=False)
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Nexus Tecnoalarm: notify.%s fallito: %s", service, err)
