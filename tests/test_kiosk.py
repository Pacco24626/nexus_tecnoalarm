"""Collaudo della sveglia dei kiosk e dell'avviso sonoro (kiosk.py).

kiosk.py importa Home Assistant: qui se ne simulano i pochi pezzi che usa (registri,
ascolto degli stati, servizi notify), e si prova cosa parte, verso chi e quando, sui fronti
dei programmi: tempo di ingresso (`pending`), allarme (`triggered`), fine, buchi del
collegamento.

Uso: python tests/test_kiosk.py
"""

from __future__ import annotations

import asyncio
import enum
import importlib
import sys
import types
from pathlib import Path

CARTELLA = Path(__file__).resolve().parent.parent / "custom_components" / "nexus_tecnoalarm"
sys.stdout.reconfigure(encoding="utf-8")  # i titoli delle notifiche hanno emoji


# ---------------------------------------------------------------------------
# Home Assistant finto: solo quello che kiosk.py, const.py e mappa.py importano
# ---------------------------------------------------------------------------
def _modulo(nome: str, **attributi) -> types.ModuleType:
    m = types.ModuleType(nome)
    for chiave, valore in attributi.items():
        setattr(m, chiave, valore)
    sys.modules[nome] = m
    return m


class Platform(str, enum.Enum):
    BINARY_SENSOR = "binary_sensor"
    SENSOR = "sensor"
    SWITCH = "switch"


class _Registro:
    def __init__(self) -> None:
        self.entities: dict[str, types.SimpleNamespace] = {}
        self.dispositivi: list = []

    def async_get_devices(self, identifiers=None):
        return list(self.dispositivi)


REGISTRO_ENTITA = _Registro()
REGISTRO_DISPOSITIVI = _Registro()
ASCOLTI: list = []


def _traccia(hass, entita, richiamo):
    voce = {"entita": list(entita), "richiamo": richiamo, "vivo": True}
    ASCOLTI.append(voce)

    def togli() -> None:
        voce["vivo"] = False

    return togli


_modulo("homeassistant")
_modulo("homeassistant.const", Platform=Platform)
_modulo("homeassistant.config_entries", ConfigEntry=object)
_modulo("homeassistant.core", CALLBACK_TYPE=object, Event=object, HomeAssistant=object,
        callback=lambda f: f)
_modulo("homeassistant.helpers")
_modulo("homeassistant.helpers.device_registry", async_get=lambda hass: REGISTRO_DISPOSITIVI)
_modulo("homeassistant.helpers.entity_registry", async_get=lambda hass: REGISTRO_ENTITA,
        EVENT_ENTITY_REGISTRY_UPDATED="entity_registry_updated")
_modulo("homeassistant.helpers.event", async_track_state_change_event=_traccia)

# Il pacchetto senza eseguire __init__.py (che vuole tutto Home Assistant).
pacchetto = types.ModuleType("nexus_tecnoalarm")
pacchetto.__path__ = [str(CARTELLA)]
sys.modules["nexus_tecnoalarm"] = pacchetto
kiosk = importlib.import_module("nexus_tecnoalarm.kiosk")
const = importlib.import_module("nexus_tecnoalarm.const")


class _Orologio:
    def __init__(self) -> None:
        self.adesso = 1000.0

    def time(self) -> float:
        return self.adesso


class _Servizi:
    def __init__(self) -> None:
        self.chiamate: list[tuple[str, dict]] = []

    async def async_call(self, dominio, servizio, dati, blocking=False):
        assert dominio == "notify"
        self.chiamate.append((servizio, dati))


class _Bus:
    def async_listen(self, evento, richiamo):
        return lambda: None


def _hass(stati: dict | None = None):
    stati = stati or {}
    leggi = types.SimpleNamespace(
        get=lambda e: types.SimpleNamespace(state=stati[e], entity_id=e) if e in stati else None)
    compiti: list = []
    return types.SimpleNamespace(loop=_Orologio(), services=_Servizi(), bus=_Bus(), states=leggi,
                                 compiti=compiti,
                                 async_create_task=lambda coro, *a, **k: compiti.append(asyncio.ensure_future(coro)))


PROGRAMMI = ["alarm_control_panel.totale", "alarm_control_panel.notte"]
for i, ident in enumerate(PROGRAMMI, start=1):
    REGISTRO_ENTITA.entities[ident] = types.SimpleNamespace(
        entity_id=ident, domain="alarm_control_panel", platform="mqtt", unique_id=f"tec_p_{i}_v30")
REGISTRO_DISPOSITIVI.dispositivi = [types.SimpleNamespace(sw_version="0.8.82")]


def _nuovo(opzioni: dict, stati: dict | None = None):
    hass = _hass(stati)
    voce = types.SimpleNamespace(options=opzioni, data={})
    waker = kiosk.KioskWaker(hass, voce)
    ASCOLTI.clear()
    waker.async_start()
    return hass, waker


async def _cambia(waker, entita: str, vecchio: str | None, nuovo: str | None) -> None:
    def stato(v):
        return None if v is None else types.SimpleNamespace(state=v, entity_id=entita)

    evento = types.SimpleNamespace(data={
        "entity_id": entita, "old_state": stato(vecchio), "new_state": stato(nuovo)})
    for voce in ASCOLTI:
        if voce["vivo"] and entita in voce["entita"]:
            await voce["richiamo"](evento)


async def _registro(hass, waker, entita: str) -> None:
    """Evento del registro entita' (rinomina, disabilitazione), poi i compiti che ha lanciato."""
    waker._su_registro(types.SimpleNamespace(data={"entity_id": entita}))
    while hass.compiti:
        await hass.compiti.pop(0)


# ---------------------------------------------------------------------------
# Le prove
# ---------------------------------------------------------------------------
falliti: list[str] = []
contati = 0


def verifica(titolo: str, condizione: bool, dettaglio: object = "") -> None:
    global contati
    contati += 1
    if not condizione:
        falliti.append(f"{titolo}: {dettaglio}")
        print(f"  NO  {titolo}  -> {dettaglio}")


def _sveglie(hass, servizio=None):
    return [d for s, d in hass.services.chiamate
            if (servizio is None or s == servizio) and d.get("data", {}).get("tag") == const.KIOSK_WAKE_TAG
            and d.get("message") != "clear_notification"]


def _comandi(hass, servizio=None):
    return [d for s, d in hass.services.chiamate
            if (servizio is None or s == servizio) and d.get("message") == const.KIOSK_HIDE_MESSAGE]


def _cancellazioni(hass, tag):
    return [s for s, d in hass.services.chiamate
            if d.get("message") == "clear_notification" and d.get("data", {}).get("tag") == tag]


def _avvisi(hass):
    return [s for s, d in hass.services.chiamate if d.get("data", {}).get("tag") == const.ENTRY_NOTIFY_TAG
            and d.get("message") != "clear_notification"]


T, N = PROGRAMMI
KIOSK = {"tastierino_preallarme": True, "kiosk_targets": ["notify.mobile_app_ipad_cucina", "mobile_app_ipad_sala"]}


async def prove() -> None:
    # Ingresso: comando e notifica di risveglio a ogni kiosk.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "pending")
    verifica("INGRESSO comando screensaver a ogni kiosk", len(_comandi(hass)) == 2, hass.services.chiamate)
    sveglie = _sveglie(hass)
    verifica("INGRESSO notifica di risveglio a ogni kiosk", [s for s, d in hass.services.chiamate if d in sveglie]
             == ["mobile_app_ipad_cucina", "mobile_app_ipad_sala"], hass.services.chiamate)
    d = sveglie[0]
    verifica("INGRESSO testo del risveglio", (d["title"], d["message"]) == const.KIOSK_WAKE_INGRESSO, d)
    verifica("INGRESSO niente banner ne' suono a tablet sveglio", d["data"].get("presentation_options") == ["list"], d)
    verifica("INGRESSO iOS critica come l'avviso (passa il Non disturbare)",
             d["data"]["push"]["interruption-level"] == "critical", d["data"]["push"])
    # Fine dell'ingresso col disinserimento: la notifica di risveglio si cancella.
    await _cambia(w, T, "pending", "disarmed")
    verifica("INGRESSO disinserito: risveglio cancellato dai kiosk",
             sorted(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == ["mobile_app_ipad_cucina", "mobile_app_ipad_sala"],
             hass.services.chiamate)

    # Allarme senza tempo di ingresso (zona istantanea).
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    sveglie = _sveglie(hass)
    verifica("ALLARME diretto: risveglio a ogni kiosk", len(sveglie) == 2 and len(_comandi(hass)) == 2,
             hass.services.chiamate)
    verifica("ALLARME testo", (sveglie[0]["title"], sveglie[0]["message"]) == const.KIOSK_WAKE_ALLARME, sveglie[0])
    verifica("ALLARME nessun avviso sonoro della lista dell'ingresso", not _avvisi(hass), hass.services.chiamate)
    await _cambia(w, N, "armed_night", "triggered")
    verifica("ALLARME un secondo programma: nessuna sveglia in piu'", len(_sveglie(hass)) == 2, len(_sveglie(hass)))
    await _cambia(w, T, "triggered", "unavailable")
    await _cambia(w, T, "unavailable", "triggered")
    verifica("ALLARME buco del collegamento: nessuna sveglia in piu'", len(_sveglie(hass)) == 2, len(_sveglie(hass)))
    await _cambia(w, T, "triggered", "disarmed")
    verifica("ALLARME un programma ancora in allarme: niente cancellazione",
             not _cancellazioni(hass, const.KIOSK_WAKE_TAG), hass.services.chiamate)
    await _cambia(w, N, "triggered", "armed_night")
    verifica("ALLARME finito tutto (anche a fine ciclo): risveglio cancellato",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
    hass.loop.adesso += 60
    await _cambia(w, T, "disarmed", "triggered")
    verifica("ALLARME nuovo piu' tardi: si risveglia di nuovo", len(_sveglie(hass)) == 4, len(_sveglie(hass)))

    # Allarme che dura: un secondo programma, o un buco del collegamento, minuti dopo non
    # risvegliano di nuovo (non e' un allarme nuovo); un rimbalzo subito dopo la fine neanche.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    hass.loop.adesso += 120
    await _cambia(w, N, "armed_night", "triggered")
    verifica("ALLARME che dura: un altro programma minuti dopo non risveglia", len(_sveglie(hass)) == 2,
             len(_sveglie(hass)))
    await _cambia(w, N, "triggered", "armed_night")
    hass.loop.adesso += 120
    await _cambia(w, T, "triggered", "unavailable")
    await _cambia(w, T, "unavailable", "triggered")
    verifica("ALLARME che dura: un buco del collegamento minuti dopo non risveglia", len(_sveglie(hass)) == 2,
             len(_sveglie(hass)))
    hass.loop.adesso += 120
    await _cambia(w, T, "triggered", "armed_away")
    hass.loop.adesso += 5
    await _cambia(w, T, "armed_away", "triggered")
    verifica("ALLARME nuovo, minuti dopo la fine del precedente: risveglia",
             len(_sveglie(hass)) == 4, len(_sveglie(hass)))
    hass.loop.adesso += 3
    await _cambia(w, T, "triggered", "armed_away")
    hass.loop.adesso += 3
    await _cambia(w, T, "armed_away", "triggered")
    verifica("ALLARME rimbalzo entro 12 s: nessuna sveglia in piu' (anti-raffica)", len(_sveglie(hass)) == 4,
             len(_sveglie(hass)))

    # Dall'ingresso all'allarme: si risveglia anche all'allarme (l'iPad puo' essere tornato in standby).
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "pending")
    hass.loop.adesso += 30
    await _cambia(w, T, "pending", "triggered")
    sveglie = _sveglie(hass)
    verifica("INGRESSO poi ALLARME: due risvegli per kiosk", len(sveglie) == 4, len(sveglie))
    verifica("INGRESSO poi ALLARME: l'ultimo e' l'allarme",
             (sveglie[-1]["title"], sveglie[-1]["message"]) == const.KIOSK_WAKE_ALLARME, sveglie[-1])
    verifica("INGRESSO poi ALLARME: niente cancellazione a meta'", not _cancellazioni(hass, const.KIOSK_WAKE_TAG),
             hass.services.chiamate)
    await _cambia(w, T, "triggered", "disarmed")
    verifica("INGRESSO poi ALLARME, disinserito: risveglio cancellato",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)

    # Due programmi in ingresso, il secondo dopo l'anti-raffica: una sola sveglia; si cancella
    # solo quando sono finiti tutti e due.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, N, "armed_night", "pending")
    hass.loop.adesso += 30
    await _cambia(w, T, "armed_away", "pending")
    verifica("DUE INGRESSI il secondo, 30 s dopo, non risveglia", len(_sveglie(hass)) == 2, len(_sveglie(hass)))
    await _cambia(w, T, "pending", "disarmed")
    verifica("DUE INGRESSI uno ancora in corso: niente cancellazione",
             not _cancellazioni(hass, const.KIOSK_WAKE_TAG), hass.services.chiamate)
    await _cambia(w, N, "pending", "disarmed")
    verifica("DUE INGRESSI finiti tutti e due: risveglio cancellato",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)

    # Tastierino automatico spento: nessuna sveglia ai kiosk (la pagina non ha niente da fare).
    hass, w = _nuovo({"tastierino_preallarme": False, "kiosk_targets": ["mobile_app_ipad_cucina"]})
    await _cambia(w, T, "armed_away", "pending")
    await _cambia(w, T, "pending", "triggered")
    verifica("TASTIERINO spento: niente comandi ne' risvegli", not _sveglie(hass) and not _comandi(hass),
             hass.services.chiamate)
    await _cambia(w, T, "triggered", "disarmed")
    verifica("TASTIERINO spento: niente da cancellare", not _cancellazioni(hass, const.KIOSK_WAKE_TAG),
             hass.services.chiamate)

    # Un kiosk anche nella lista dell'avviso sonoro: all'ingresso una notifica sola (l'avviso).
    hass, w = _nuovo({**KIOSK, "entry_notify_targets": ["notify.mobile_app_ipad_cucina"]})
    await _cambia(w, T, "armed_away", "pending")
    verifica("DOPPIONE all'ingresso: il kiosk con l'avviso non riceve anche il risveglio",
             [s for s, d in hass.services.chiamate if d in _sveglie(hass)] == ["mobile_app_ipad_sala"],
             hass.services.chiamate)
    verifica("DOPPIONE l'avviso sonoro parte", _avvisi(hass) == ["mobile_app_ipad_cucina"], hass.services.chiamate)
    hass.loop.adesso += 30
    await _cambia(w, T, "pending", "triggered")
    verifica("DOPPIONE all'allarme il risveglio va a tutti i kiosk",
             len([d for d in _sveglie(hass) if d["title"] == const.KIOSK_WAKE_ALLARME[0]]) == 2, hass.services.chiamate)
    verifica("DOPPIONE all'allarme l'avviso dell'ingresso resta (non cancellato)",
             not _cancellazioni(hass, const.ENTRY_NOTIFY_TAG), hass.services.chiamate)

    # Gateway vecchio: `pending` e' l'uscita, niente; un `triggered` (non c'e', ma se ci fosse) sveglia.
    REGISTRO_DISPOSITIVI.dispositivi = [types.SimpleNamespace(sw_version="0.8.50")]
    try:
        hass, w = _nuovo(dict(KIOSK))
        await _cambia(w, T, "disarmed", "pending")
        verifica("GATEWAY vecchio: l'uscita non sveglia", not hass.services.chiamate, hass.services.chiamate)
    finally:
        REGISTRO_DISPOSITIVI.dispositivi = [types.SimpleNamespace(sw_version="0.8.82")]

    # La fine dell'allarme vista dopo un buco (`unavailable`), o su un'entita' ricreata:
    # si cancella lo stesso, e l'allarme dopo risveglia di nuovo.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    await _cambia(w, T, "triggered", "unavailable")
    await _cambia(w, T, "unavailable", "disarmed")
    verifica("BUCO fine dell'allarme dopo unavailable: risveglio cancellato",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
    hass.loop.adesso += 600
    await _cambia(w, N, "armed_night", "triggered")
    verifica("BUCO l'allarme dopo risveglia di nuovo", len(_sveglie(hass)) == 4, len(_sveglie(hass)))
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    await _cambia(w, T, "triggered", None)
    await _cambia(w, T, None, "unavailable")
    await _cambia(w, T, "unavailable", "unknown")
    await _cambia(w, T, "unknown", "disarmed")
    verifica("RICREATA fine dell'allarme su entita' ricreata: risveglio cancellato",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)

    # Un buco del collegamento durante l'ingresso (piu' lungo dell'anti-raffica): al ritorno
    # dello stato in cache niente seconda sveglia ne' secondo avviso; la fine, anche vista
    # dopo il buco, cancella tutti e due.
    hass, w = _nuovo({**KIOSK, "entry_notify_targets": ["mobile_app_telefono"]})
    await _cambia(w, T, "armed_away", "pending")
    hass.loop.adesso += 35
    await _cambia(w, T, "pending", "unavailable")
    await _cambia(w, T, "unavailable", "pending")
    verifica("BUCO INGRESSO ritorno in cache: nessuna sveglia in piu'", len(_sveglie(hass)) == 2,
             len(_sveglie(hass)))
    verifica("BUCO INGRESSO ritorno in cache: nessun avviso in piu'", _avvisi(hass) == ["mobile_app_telefono"],
             _avvisi(hass))
    await _cambia(w, T, "pending", "unavailable")
    await _cambia(w, T, "unavailable", "disarmed")
    verifica("BUCO INGRESSO fine dopo unavailable: risveglio cancellato",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
    verifica("BUCO INGRESSO fine dopo unavailable: avviso cancellato",
             _cancellazioni(hass, const.ENTRY_NOTIFY_TAG) == ["mobile_app_telefono"], hass.services.chiamate)
    hass.loop.adesso += 60
    await _cambia(w, T, "disarmed", "pending")
    verifica("BUCO INGRESSO l'ingresso dopo risveglia di nuovo", len(_sveglie(hass)) == 4, len(_sveglie(hass)))

    # Ricarica dell'integrazione (opzioni, un tablet abilitato) durante l'allarme o l'ingresso:
    # il waker nuovo riprende dagli stati e alla fine cancella.
    hass, w = _nuovo(dict(KIOSK), {T: "triggered", N: "armed_night"})
    await _cambia(w, N, "armed_night", "triggered")
    verifica("RICARICA in allarme: un altro programma non risveglia", not _sveglie(hass), hass.services.chiamate)
    await _cambia(w, N, "triggered", "armed_night")
    verifica("RICARICA in allarme: ancora un programma in allarme, niente cancellazione",
             not _cancellazioni(hass, const.KIOSK_WAKE_TAG), hass.services.chiamate)
    await _cambia(w, T, "triggered", "disarmed")
    verifica("RICARICA in allarme: alla fine il risveglio si cancella",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
    hass, w = _nuovo({**KIOSK, "entry_notify_targets": ["mobile_app_telefono"]}, {T: "pending"})
    await _cambia(w, T, "pending", "disarmed")
    verifica("RICARICA in ingresso: alla fine risveglio e avviso si cancellano",
             len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2
             and _cancellazioni(hass, const.ENTRY_NOTIFY_TAG) == ["mobile_app_telefono"], hass.services.chiamate)
    hass, w = _nuovo(dict(KIOSK), {T: "disarmed", N: "armed_night"})
    await _cambia(w, T, "disarmed", "pending")
    verifica("RICARICA a riposo: l'ingresso dopo sveglia", len(_sveglie(hass)) == 2, hass.services.chiamate)
    REGISTRO_DISPOSITIVI.dispositivi = [types.SimpleNamespace(sw_version="0.8.50")]
    try:
        hass, w = _nuovo(dict(KIOSK), {T: "pending"})
        await _cambia(w, T, "pending", "armed_away")
        verifica("RICARICA gateway vecchio: il pending (uscita) non e' un ingresso", not hass.services.chiamate,
                 hass.services.chiamate)
    finally:
        REGISTRO_DISPOSITIVI.dispositivi = [types.SimpleNamespace(sw_version="0.8.82")]

    # Programma rinominato durante l'allarme: il vecchio id non resta nell'insieme.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    T2 = "alarm_control_panel.totale_casa"
    voce = REGISTRO_ENTITA.entities.pop(T)
    REGISTRO_ENTITA.entities[T2] = types.SimpleNamespace(**{**vars(voce), "entity_id": T2})
    try:
        w._su_registro(types.SimpleNamespace(data={"entity_id": T2}))
        await _cambia(w, T2, None, "triggered")
        await _cambia(w, T2, "triggered", "disarmed")
        verifica("RINOMINA in allarme: alla fine il risveglio si cancella",
                 len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
    finally:
        REGISTRO_ENTITA.entities.pop(T2)
        REGISTRO_ENTITA.entities[T] = voce

    # Programma rinominato durante l'ingresso: alla fine risveglio e avviso si cancellano.
    hass, w = _nuovo({**KIOSK, "entry_notify_targets": ["mobile_app_telefono"]})
    await _cambia(w, T, "armed_away", "pending")
    voce = REGISTRO_ENTITA.entities.pop(T)
    REGISTRO_ENTITA.entities[T2] = types.SimpleNamespace(**{**vars(voce), "entity_id": T2})
    try:
        w._su_registro(types.SimpleNamespace(data={"entity_id": T2}))
        await _cambia(w, T2, None, "pending")
        await _cambia(w, T2, "pending", "disarmed")
        verifica("RINOMINA in ingresso: alla fine risveglio e avviso si cancellano",
                 len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2
                 and _cancellazioni(hass, const.ENTRY_NOTIFY_TAG) == ["mobile_app_telefono"],
                 hass.services.chiamate)
    finally:
        REGISTRO_ENTITA.entities.pop(T2)
        REGISTRO_ENTITA.entities[T] = voce

    # Rinomina a ingresso (o allarme) in corso, oltre l'anti-raffica: il programma e' lo stesso
    # (stesso unique_id), niente seconda sveglia ne' secondo avviso; alla fine si cancella.
    for stato, dopo in (("pending", 20), ("triggered", 60)):
        hass, w = _nuovo({**KIOSK, "entry_notify_targets": ["mobile_app_telefono"]})
        await _cambia(w, T, "armed_away", stato)
        hass.loop.adesso += dopo
        voce = REGISTRO_ENTITA.entities.pop(T)
        REGISTRO_ENTITA.entities[T2] = types.SimpleNamespace(**{**vars(voce), "entity_id": T2})
        try:
            await _registro(hass, w, T2)
            await _cambia(w, T2, None, stato)
            verifica(f"RINOMINA a +{dopo} s ({stato}): nessuna sveglia in piu'", len(_sveglie(hass)) == 2,
                     len(_sveglie(hass)))
            verifica(f"RINOMINA a +{dopo} s ({stato}): nessun avviso in piu'",
                     len(_avvisi(hass)) == (1 if stato == "pending" else 0), _avvisi(hass))
            await _cambia(w, T2, stato, "disarmed")
            verifica(f"RINOMINA a +{dopo} s ({stato}): alla fine il risveglio si cancella",
                     len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
        finally:
            REGISTRO_ENTITA.entities.pop(T2)
            REGISTRO_ENTITA.entities[T] = voce

    # Programma disabilitato (e lasciato cosi') durante l'allarme o l'ingresso: vale come una
    # fine, e gli allarmi e gli ingressi dopo sugli altri programmi svegliano.
    for stato in ("triggered", "pending"):
        hass, w = _nuovo({**KIOSK, "entry_notify_targets": ["mobile_app_telefono"]})
        await _cambia(w, T, "armed_away", stato)
        REGISTRO_ENTITA.entities[T].disabled_by = "user"
        try:
            await _cambia(w, T, stato, None)
            await _registro(hass, w, T)
            verifica(f"DISABILITATO ({stato}): risveglio cancellato",
                     len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
            verifica(f"DISABILITATO ({stato}): avviso cancellato solo se era un ingresso",
                     len(_cancellazioni(hass, const.ENTRY_NOTIFY_TAG)) == (1 if stato == "pending" else 0),
                     hass.services.chiamate)
            hass.loop.adesso += 600
            await _cambia(w, N, "armed_night", stato)
            verifica(f"DISABILITATO ({stato}): l'altro programma dopo sveglia", len(_sveglie(hass)) == 4,
                     len(_sveglie(hass)))
            await _cambia(w, N, stato, "armed_night")
            verifica(f"DISABILITATO ({stato}): e alla sua fine si cancella",
                     len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 4, hass.services.chiamate)
        finally:
            del REGISTRO_ENTITA.entities[T].disabled_by
    # Due programmi in allarme, uno disabilitato: l'altro e' ancora dentro, niente cancellazione;
    # alla sua fine si'.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    await _cambia(w, N, "armed_night", "triggered")
    REGISTRO_ENTITA.entities[N].disabled_by = "user"
    try:
        await _cambia(w, N, "triggered", None)
        await _registro(hass, w, N)
        verifica("DISABILITATO uno di due in allarme: niente cancellazione",
                 not _cancellazioni(hass, const.KIOSK_WAKE_TAG), hass.services.chiamate)
        await _cambia(w, T, "triggered", "disarmed")
        verifica("DISABILITATO uno di due: alla fine dell'altro si cancella",
                 len(_cancellazioni(hass, const.KIOSK_WAKE_TAG)) == 2, hass.services.chiamate)
    finally:
        del REGISTRO_ENTITA.entities[N].disabled_by
    # Disabilitato un programma a riposo mentre un altro e' in allarme: niente cancellazione.
    hass, w = _nuovo(dict(KIOSK))
    await _cambia(w, T, "armed_away", "triggered")
    REGISTRO_ENTITA.entities[N].disabled_by = "user"
    try:
        await _cambia(w, N, "armed_night", None)
        await _registro(hass, w, N)
        verifica("DISABILITATO un altro a riposo: niente cancellazione",
                 not _cancellazioni(hass, const.KIOSK_WAKE_TAG), hass.services.chiamate)
    finally:
        del REGISTRO_ENTITA.entities[N].disabled_by

    # Nessun kiosk nella lista: niente.
    hass, w = _nuovo({"tastierino_preallarme": True, "kiosk_targets": []})
    await _cambia(w, T, "armed_away", "triggered")
    await _cambia(w, T, "triggered", "disarmed")
    verifica("LISTA vuota: nessuna chiamata", not hass.services.chiamate, hass.services.chiamate)


asyncio.run(prove())
if falliti:
    print(f"\nKIOSK: {len(falliti)} CONTROLLI FALLITI su {contati}")
    sys.exit(1)
print(f"\nKIOSK: TUTTI I CONTROLLI SUPERATI ({contati})")
