"""Al tempo di ingresso e all'allarme: sveglia i kiosk e, su richiesta, manda ai
dispositivi scelti una notifica con suono ("c'e' l'antifurto acceso").

Due azioni distinte, con liste e scopi separati:

- SVEGLIA KIOSK (`kiosk_targets`), quando un programma alarm_control_panel passa a
  `pending` (ingresso) e quando passa a `triggered` (allarme, anche senza tempo di ingresso):
  message "kiosk_hide_screensaver" (toglie lo screensaver della Companion) e una notifica di
  risveglio, che accende lo schermo di un iPad in standby (il comando da solo non lo fa).
  Cosi' la pagina si sveglia, mostra il tastierino e suona. Solo se il tastierino automatico
  e' acceso (senza, la pagina non avrebbe niente da mostrare ne' da suonare). La notifica di
  risveglio si cancella quando ingresso e allarme sono finiti.
- AVVISO SONORO (`entry_notify_targets`): una notifica con suono (iOS critica di default,
  Android canale "Tempo di ingresso") che avvisa chi entra che l'antifurto e' inserito. Il
  suono esce sul dispositivo scelto (il tablet a muro vicino alla porta). Indipendente dal
  tastierino automatico. Si cancella al disinserimento; a un allarme vero (`triggered`) la
  si lascia.

Al tempo di ingresso, entrambe solo quando il gateway distingue l'ingresso dall'uscita
(>= GATEWAY_INGRESSO): prima `pending` era il tempo d'USCITA (e `triggered` non c'era).
Consegna LOCALE (funziona col cloud spento); una sola volta per tempo di ingresso e per
allarme (anti-raffica).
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
    KIOSK_WAKE_ALLARME,
    KIOSK_WAKE_CHANNEL,
    KIOSK_WAKE_INGRESSO,
    KIOSK_WAKE_TAG,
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
        self._uid: dict[str, str] = {}  # entity_id -> unique_id dei programmi
        self._last_entry: float | None = None  # ultimo inizio ingresso gestito, anti-raffica
        self._in_ingresso: set[str] = set()  # programmi ora in `pending` (sotto gate valido)
        self._last_alarm: float | None = None  # ultimo inizio allarme gestito, anti-raffica
        self._in_allarme: set[str] = set()  # programmi ora in `triggered`
        self._sveglia_mandata = False  # c'e' una notifica di risveglio da cancellare

    def _opt(self, key: str, default):
        """Legge un'opzione (options prevale su data, poi default)."""
        if key in self.entry.options:
            return self.entry.options[key]
        return self.entry.data.get(key, default)

    @callback
    def async_start(self) -> None:
        self._aggiorna_programmi()
        # Dopo una ricarica (opzioni, abilitazione di un tablet) l'ingresso o l'allarme in
        # corso restano da chiudere: si riprendono dagli stati attuali, cosi' alla fine la
        # notifica di risveglio (e l'avviso) si cancellano.
        ingresso_valido = almeno_versione(self._versione_gateway, GATEWAY_INGRESSO)
        for entita in self._programmi:
            stato = self.hass.states.get(entita)
            if stato is None:
                continue
            if stato.state == STATO_ALLARME:
                self._in_allarme.add(entita)
            elif stato.state == STATO_INGRESSO and ingresso_valido:
                self._in_ingresso.add(entita)
        if self._in_allarme or self._in_ingresso:
            self._sveglia_mandata = True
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
        voci = {
            voce.entity_id: voce.unique_id
            for voce in registro.entities.values()
            if voce.domain == "alarm_control_panel"
            and voce.platform == "mqtt"
            and not getattr(voce, "disabled_by", None)
            and _SCHEMA_PROGRAMMA.match(voce.unique_id or "")
        }
        programmi = sorted(voci)
        if programmi == self._programmi:
            return
        self._programmi = programmi
        # Rinomina: stesso unique_id, entity_id nuovo -> l'insieme segue il programma.
        # Un id tolto non mandera' piu' eventi: non deve restare negli insiemi.
        per_uid = {uid: eid for eid, uid in voci.items()}

        def segui(insieme: set[str]) -> set[str]:
            return {per_uid.get(self._uid.get(e), e) for e in insieme} & voci.keys()

        prima_ingresso = bool(self._in_ingresso)
        prima_tutti = len(self._in_allarme) + len(self._in_ingresso)
        self._in_allarme = segui(self._in_allarme)
        self._in_ingresso = segui(self._in_ingresso)
        self._uid = voci
        if len(self._in_allarme) + len(self._in_ingresso) < prima_tutti:
            # Uscito dagli insiemi (tolto o disabilitato): vale come una fine.
            self.hass.async_create_task(
                self._chiudi_usciti(prima_ingresso and not self._in_ingresso)
            )
        if self._unsub_stati is not None:
            self._unsub_stati()
            self._unsub_stati = None
        if programmi:
            self._unsub_stati = async_track_state_change_event(
                self.hass, programmi, self._su_stato
            )

    async def _chiudi_usciti(self, ingresso_svuotato: bool) -> None:
        if ingresso_svuotato:
            await self._cancella_avviso()
        await self._forse_cancella_sveglia("disarmed")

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

        # FRONTE verso l'allarme (anche da `pending`: sotto si chiude anche l'ingresso).
        # Un ritorno da `unavailable`/`unknown` non e' un allarme nuovo: l'insieme lo ricorda.
        if new_s == STATO_ALLARME and old_s != STATO_ALLARME:
            primo = not self._in_allarme
            self._in_allarme.add(entity)
            if primo:
                await self._inizio_allarme()

        # FINE dell'allarme: un programma dell'insieme passa ad altro stato (non un buco del
        # collegamento). Si guarda l'insieme e non il vecchio stato: la fine puo' arrivare
        # dopo un `unavailable`/`unknown`, o su un'entita' ricreata.
        if entity in self._in_allarme and new_s not in (STATO_ALLARME, "unavailable", "unknown"):
            self._in_allarme.discard(entity)
            await self._forse_cancella_sveglia(new_s)

        # FRONTE verso il tempo di ingresso.
        if new_s == STATO_INGRESSO and old_s != STATO_INGRESSO:
            # Solo se il gateway distingue l'ingresso dall'uscita: prima della
            # GATEWAY_INGRESSO `pending` e' l'USCITA, non si sveglia e non si avvisa.
            if not almeno_versione(self._versione_gateway, GATEWAY_INGRESSO):
                return
            # Un ritorno da un buco (il programma e' ancora nell'insieme) non e' un primo.
            primo = not self._in_ingresso
            self._in_ingresso.add(entity)
            if primo:
                await self._inizio_ingresso()
            return

        # FINE del tempo di ingresso: un programma dell'insieme (o un `pending` non tracciato)
        # passa ad altro stato. Un buco del collegamento (`unavailable`/`unknown`) non e' una
        # fine: il programma resta nell'insieme, e al ritorno a `pending` non riparte niente.
        if (entity in self._in_ingresso or old_s == STATO_INGRESSO) and new_s not in (
            STATO_INGRESSO, "unavailable", "unknown"
        ):
            tracciato = entity in self._in_ingresso
            self._in_ingresso.discard(entity)
            # L'avviso sonoro si cancella su QUALUNQUE fine del tempo di ingresso (disinserito
            # o ri-armato a fine tempo su certi firmware), e solo quando nessun programma e'
            # piu' in ingresso. ECCEZIONE: a un allarme vero (`triggered`) la notifica si
            # LASCIA, di proposito.
            if tracciato and new_s != STATO_ALLARME and not self._in_ingresso:
                await self._cancella_avviso()
            await self._forse_cancella_sveglia(new_s)

    async def _inizio_ingresso(self) -> None:
        # Anti-raffica: una sola volta per tempo di ingresso (rimbalzi di stato, o piu'
        # programmi che entrano insieme). Lo screensaver e' gia' via dopo la prima.
        now = self.hass.loop.time()
        if self._last_entry is not None and (now - self._last_entry) < KIOSK_DEBOUNCE_SEC:
            return
        self._last_entry = now

        # 1) Sveglia i kiosk. Chi riceve anche l'avviso sonoro ha gia' la sua notifica, che lo
        # accende: niente doppione.
        await self._sveglia_kiosk(KIOSK_WAKE_INGRESSO, self._opt(CONF_ENTRY_NOTIFY_TARGETS, []))

        # 2) Avviso sonoro: indipendente dal tastierino, ai dispositivi scelti.
        for svc in self._opt(CONF_ENTRY_NOTIFY_TARGETS, []):
            await self._call_notify(svc, self._payload_avviso())

    async def _inizio_allarme(self) -> None:
        # Anti-raffica: una sola sveglia per allarme (piu' programmi, rimbalzi di stato).
        now = self.hass.loop.time()
        if self._last_alarm is not None and (now - self._last_alarm) < KIOSK_DEBOUNCE_SEC:
            return
        self._last_alarm = now
        # Anche dopo l'ingresso: un tempo di ingresso piu' lungo del blocco automatico avrebbe
        # rimandato l'iPad in standby. La notifica nuova prende il posto di quella di prima.
        await self._sveglia_kiosk(KIOSK_WAKE_ALLARME, ())

    async def _sveglia_kiosk(self, testi: tuple[str, str], salta) -> None:
        """Toglie lo screensaver ai kiosk e li sveglia dallo standby con una notifica (non
        a quelli in `salta`, che ne ricevono gia' una). Solo col tastierino automatico acceso:
        senza, la pagina non ha niente da mostrare ne' da suonare."""
        if not self._opt(CONF_TASTIERINO_PREALLARME, DEFAULT_TASTIERINO_PREALLARME):
            return
        gia = {_servizio(s) for s in salta or ()}
        for svc in self._opt(CONF_KIOSK_TARGETS, []):
            await self._call_notify(svc, {"message": KIOSK_HIDE_MESSAGE})
            if _servizio(svc) and _servizio(svc) not in gia:
                await self._call_notify(svc, self._payload_sveglia(*testi))
                self._sveglia_mandata = True

    async def _forse_cancella_sveglia(self, new_s: str) -> None:
        """Cancella la notifica di risveglio dai kiosk quando ingresso e allarme sono finiti
        (non su un buco del collegamento)."""
        if not self._sveglia_mandata or self._in_ingresso or self._in_allarme:
            return
        if new_s in (STATO_INGRESSO, STATO_ALLARME, "unavailable", "unknown"):
            return
        self._sveglia_mandata = False
        payload = {"message": "clear_notification", "data": {"tag": KIOSK_WAKE_TAG}}
        for svc in self._opt(CONF_KIOSK_TARGETS, []):
            await self._call_notify(svc, payload)

    def _payload_sveglia(self, titolo: str, messaggio: str) -> dict:
        data: dict = {
            "tag": KIOSK_WAKE_TAG,
            "channel": KIOSK_WAKE_CHANNEL,  # Android: canale proprio, silenziabile a parte
            "importance": "high",
            "priority": "high",
            "ttl": 0,
            "notification_icon": "mdi:shield-home",
            # App in primo piano (tablet gia' sveglio): niente banner sopra il tastierino ne'
            # suono, la pagina suona da se'. In standby arriva normale e accende lo schermo.
            "presentation_options": ["list"],
            # iOS: come l'avviso (critica di default, passa anche il «Non disturbare»). In
            # Accesso Guidato iOS non la fa suonare; fuori, il suono dell'avviso una volta.
            "push": self._push_ios(),
        }
        return {"title": titolo, "message": messaggio, "data": data}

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
        service = _servizio(service)
        if not service:
            return
        try:
            await self.hass.services.async_call("notify", service, payload, blocking=False)
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Nexus Tecnoalarm: notify.%s fallito: %s", service, err)


def _servizio(service: object) -> str:
    """Il nome del servizio notify: accetta "notify.x" o "x"."""
    return str(service or "").strip().split(".")[-1]
