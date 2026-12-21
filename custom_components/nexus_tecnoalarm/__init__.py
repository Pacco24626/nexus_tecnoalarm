"""Integrazione Nexus Tecnoalarm Keypad.

Dalla 2.0.0 la configurazione avviene solo dall'interfaccia: il blocco
`nexus_tecnoalarm:` in configuration.yaml non serve piu' e va rimosso.

L'integrazione serve e registra da sola la card Lovelace: niente risorsa da
aggiungere a mano, e l'URL porta la versione del pacchetto, cosi' a ogni
aggiornamento il browser ricarica il file invece di servire quello in cache.
"""

from __future__ import annotations

import logging
import os
from urllib.parse import urlsplit

import voluptuous as vol
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.service import async_register_admin_service
from homeassistant.loader import async_get_integration

from .const import (
    ATTR_DISPOSITIVO_ID,
    ATTR_DISPOSITIVO_NOME,
    ATTR_ENTRY_ID,
    ATTR_KEY_CODE,
    CARD_FILES,
    CARD_URL_BASE,
    CONF_DISPOSITIVI_PREALLARME,
    DOMAIN,
    GUARDIANO_FILENAME,
    PLATFORMS,
    SERVICE_DIMENTICA_DISPOSITIVO,
    SERVICE_KEYPAD_PRESENCE,
    SERVICE_REGISTRA_DISPOSITIVO,
    SERVICE_SEND_KEY,
)
from .dispositivi import con_dispositivo, senza_dispositivo
from .gateway import KeypadGateway
from .kiosk import KioskWaker

_LOGGER = logging.getLogger(__name__)

# L'integrazione non accetta configurazione YAML: dichiararlo esplicitamente
# fa emettere a Home Assistant un avviso chiaro a chi ha ancora il vecchio
# blocco in configuration.yaml, invece di un errore oscuro.
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

SEND_KEY_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_KEY_CODE): vol.All(vol.Coerce(int), vol.Range(min=0, max=15)),
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)

PRESENCE_SCHEMA = vol.Schema({vol.Optional(ATTR_ENTRY_ID): cv.string})

REGISTRA_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_DISPOSITIVO_ID): cv.string,
        vol.Optional(ATTR_DISPOSITIVO_NOME): cv.string,
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)
DIMENTICA_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_DISPOSITIVO_ID): cv.string,
        vol.Optional(ATTR_ENTRY_ID): cv.string,
    }
)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Configura un gateway."""
    await _async_register_card(hass)

    gateway = KeypadGateway(hass, entry)
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = gateway
    await gateway.async_start()

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    _async_register_services(hass)

    # Sveglia i kiosk dallo screensaver quando parte il tempo di ingresso (tastierino
    # automatico). Indipendente dal resto: ascolta gli stati dei programmi. Cambiare le
    # opzioni (kiosk_targets, tastierino) ricarica la voce, quindi il waker rinasce aggiornato.
    waker = KioskWaker(hass, entry)
    waker.async_start()
    entry.async_on_unload(waker.async_stop)

    entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Scarica un gateway, rilasciando la tastiera."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        gateway: KeypadGateway = hass.data[DOMAIN].pop(entry.entry_id)
        await gateway.async_stop()

        if not _gateways(hass):
            hass.services.async_remove(DOMAIN, SERVICE_SEND_KEY)
            hass.services.async_remove(DOMAIN, SERVICE_KEYPAD_PRESENCE)
            hass.services.async_remove(DOMAIN, SERVICE_REGISTRA_DISPOSITIVO)
            hass.services.async_remove(DOMAIN, SERVICE_DIMENTICA_DISPOSITIVO)
    return unload_ok


async def _async_reload_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


def _gateways(hass: HomeAssistant) -> dict[str, KeypadGateway]:
    return {k: v for k, v in hass.data.get(DOMAIN, {}).items() if isinstance(v, KeypadGateway)}


# -----------------------------------------------------------------------------
# Card Lovelace
# -----------------------------------------------------------------------------
async def _async_register_card(hass: HomeAssistant) -> None:
    """Serve la card e la registra come modulo del frontend, una volta sola."""
    dominio = hass.data.setdefault(DOMAIN, {})
    if dominio.get("card_registrata"):
        return

    www_dir = os.path.join(os.path.dirname(__file__), "www")
    # L'accesso al filesystem va fuori dall'event loop: Home Assistant segnala
    # le blocking call, e su alcune versioni le tratta come errore.
    if not await hass.async_add_executor_job(os.path.isdir, www_dir):
        _LOGGER.warning("Cartella www assente: la card non verra' servita")
        return

    try:
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL_BASE, www_dir, False)]
        )
    except RuntimeError as err:
        # Percorso gia' registrato da un avvio precedente: non e' un motivo
        # per far fallire la configurazione dell'integrazione.
        _LOGGER.debug("Percorso statico gia' registrato: %s", err)

    integration = await async_get_integration(hass, DOMAIN)
    # Due card nello stesso pacchetto, la tastiera e la scheda allarme: ognuna
    # e' una risorsa a se', con la versione nell'URL per scavalcare la cache.
    urls = {
        nome: f"{CARD_URL_BASE}/{nome}?v={integration.version}" for nome in CARD_FILES
    }

    # Il guardiano del preallarme deve girare su OGNI pagina: le risorse
    # Lovelace le carica il pannello Lovelace, e dalla 2026.10 la pagina
    # iniziale di Home Assistant e' il pannello «home», che plancia non e'. Un
    # tablet lasciato li' non avrebbe nessuno in ascolto. `add_extra_js_url`
    # mette il modulo nell'indice del frontend, uguale per tutti i pannelli.
    #
    # Qui ci va il guardiano e NON la scheda, e la differenza e' sostanziale: i
    # moduli del frontend girano prima che Home Assistant installi il registro
    # che sostituisce `window.customElements`, e una card registrata a quel
    # punto Lovelace non la trova piu' («Custom element doesn't exist»). Il
    # guardiano non definisce nessun elemento, quindi parte presto senza danno
    # e la scheda la carica lui quando serve.
    add_extra_js_url(
        hass, f"{CARD_URL_BASE}/{GUARDIANO_FILENAME}?v={integration.version}"
    )
    # La stessa versione va nella mappa (`guardiano_v`): una pagina che ha caricato un
    # guardiano diverso, aperta prima di un aggiornamento, si ricarica da sola a riposo.
    dominio["guardiano_v"] = str(integration.version)

    async def _registra_tutte() -> None:
        for nome, url in urls.items():
            await _async_registra_risorsa(hass, nome, url)

    if hass.is_running:
        await _registra_tutte()
    else:
        # Scrivere nella collezione delle risorse Lovelace mentre Home
        # Assistant sta ancora avviando significa toccare lo storage in una
        # fase gia' affollata: si aspetta che il boot sia concluso.
        async def _dopo_avvio(_event) -> None:
            await _registra_tutte()

        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, _dopo_avvio)

    dominio["card_registrata"] = True
    _LOGGER.debug("Card registrate: %s", ", ".join(urls.values()))


def _percorso(risorsa: dict) -> str:
    """Il percorso dell'URL di una risorsa, senza la versione in coda."""
    return urlsplit(risorsa.get("url") or "").path


async def _async_registra_risorsa(hass: HomeAssistant, nome_file: str, url: str) -> None:
    """Registra la card come risorsa Lovelace.

    E' l'unico meccanismo che Lovelace ATTENDE prima di disegnare le schede.
    `add_extra_js_url` carica il modulo in modo asincrono e non atteso: la
    plancia puo' disegnare prima che l'elemento sia definito e ripiegare su
    "Custom element doesn't exist", che e' esattamente cosa succedeva nella
    2.0.1. Resta come ripiego per le installazioni con Lovelace in modalita'
    YAML, dove le risorse non sono modificabili da codice.
    """
    lovelace = hass.data.get("lovelace")
    resources = getattr(lovelace, "resources", None)
    if resources is None and isinstance(lovelace, dict):
        resources = lovelace.get("resources")

    if resources is None:
        _LOGGER.debug("Risorse Lovelace non disponibili: uso add_extra_js_url")
        add_extra_js_url(hass, url)
        return

    try:
        await resources.async_get_info()
        # Si riconosce SOLO la propria risorsa, confrontando il percorso intero
        # senza la versione in coda. Il confronto per sottostringa prendeva anche
        # una risorsa /local/ o /hacsfiles/ aggiunta a mano dall'utente e la
        # riscriveva, puntandola altrove.
        percorso_mio = f"{CARD_URL_BASE}/{nome_file}"
        voci = list(resources.async_items())
        esistente = next((r for r in voci if _percorso(r) == percorso_mio), None)
        altrove = [
            r.get("url")
            for r in voci
            if _percorso(r) != percorso_mio and _percorso(r).endswith(f"/{nome_file}")
        ]
        if altrove:
            _LOGGER.warning(
                "Un'altra risorsa Lovelace serve lo stesso file (%s): non la tocco, "
                "ma finche' resta la scheda viene caricata due volte. Toglila dalle "
                "risorse della plancia.",
                ", ".join(a for a in altrove if a),
            )
        if esistente is None:
            await resources.async_create_item({"res_type": "module", "url": url})
            _LOGGER.info("Risorsa Lovelace della card creata: %s", url)
        elif esistente.get("url") != url:
            # Aggiornamento di versione: si riscrive l'URL invece di crearne
            # un secondo, che caricherebbe il file due volte.
            await resources.async_update_item(esistente["id"], {"url": url})
            _LOGGER.info("Risorsa Lovelace della card aggiornata: %s", url)
    except Exception as err:  # noqa: BLE001
        # Lovelace in modalita' YAML, o collezione non scrivibile.
        _LOGGER.warning(
            "Impossibile registrare la risorsa Lovelace (%s). "
            "Aggiungila a mano come modulo JavaScript: %s",
            err,
            url,
        )
        add_extra_js_url(hass, url)


# -----------------------------------------------------------------------------
# Servizi
# -----------------------------------------------------------------------------
def _async_register_services(hass: HomeAssistant) -> None:
    if hass.services.has_service(DOMAIN, SERVICE_SEND_KEY):
        return

    def _seleziona(call: ServiceCall) -> KeypadGateway:
        """Il gateway a cui parlare.

        Con un solo gateway non serve dire quale; con piu' d'uno va indicato,
        perche' mandare un tasto alla tastiera sbagliata non e' un errore
        recuperabile.
        """
        gateways = _gateways(hass)
        if not gateways:
            raise HomeAssistantError("Nessun gateway Tecnoalarm configurato")

        entry_id = call.data.get(ATTR_ENTRY_ID)
        if entry_id:
            if entry_id not in gateways:
                raise ServiceValidationError(f"Gateway {entry_id} non trovato")
            return gateways[entry_id]

        if len(gateways) > 1:
            raise ServiceValidationError(
                "Piu' gateway configurati: indica entry_id nella chiamata"
            )
        return next(iter(gateways.values()))

    async def handle_send_key(call: ServiceCall) -> None:
        gateway = _seleziona(call)
        # Spenta e non connessa sono due cose diverse, e chi legge l'errore sta
        # cercando di capire quale: una si risolve con un interruttore, l'altra
        # andando a vedere perche' il gateway non risponde.
        if not gateway.accesa:
            raise HomeAssistantError("Tastiera remota spenta: tasto non inviato")
        if not await gateway.async_send_key(call.data[ATTR_KEY_CODE]):
            raise HomeAssistantError("Tastiera non connessa: tasto non inviato")

    async def handle_presence(call: ServiceCall) -> None:
        entry_id = call.data.get(ATTR_ENTRY_ID)
        for identificativo, gateway in _gateways(hass).items():
            if entry_id in (None, identificativo):
                gateway.note_presence()

    def _scrivi_dispositivi(call: ServiceCall, elenco_nuovo) -> None:
        """Salva l'elenco nelle opzioni della voce di configurazione.

        Scrivere le opzioni fa ricaricare l'integrazione: le entita' spariscono
        per un paio di secondi. E' accettabile perche' succede quando qualcuno
        accende o spegne l'interruttore su un tablet, non durante l'uso.
        """
        entry = _seleziona(call).entry
        opzioni = {**entry.options}
        if opzioni.get(CONF_DISPOSITIVI_PREALLARME) == elenco_nuovo:
            return
        opzioni[CONF_DISPOSITIVI_PREALLARME] = elenco_nuovo
        hass.config_entries.async_update_entry(entry, options=opzioni)

    async def handle_registra(call: ServiceCall) -> None:
        entry = _seleziona(call).entry
        attuale = {**entry.data, **entry.options}.get(CONF_DISPOSITIVI_PREALLARME)
        nuovo = con_dispositivo(
            attuale, call.data[ATTR_DISPOSITIVO_ID], call.data.get(ATTR_DISPOSITIVO_NOME)
        )
        if not any(v["id"] == call.data[ATTR_DISPOSITIVO_ID].strip().lower() for v in nuovo):
            raise ServiceValidationError(
                "Identificativo non valido, oppure l'elenco dei dispositivi e' pieno"
            )
        _scrivi_dispositivi(call, nuovo)

    async def handle_dimentica(call: ServiceCall) -> None:
        entry = _seleziona(call).entry
        attuale = {**entry.data, **entry.options}.get(CONF_DISPOSITIVI_PREALLARME)
        _scrivi_dispositivi(call, senza_dispositivo(attuale, call.data[ATTR_DISPOSITIVO_ID]))

    hass.services.async_register(DOMAIN, SERVICE_SEND_KEY, handle_send_key, SEND_KEY_SCHEMA)
    # Abilitare o revocare un tablet scrive le opzioni della voce e fa ricaricare
    # l'integrazione: e' un atto di configurazione, non d'uso quotidiano, e lo fa
    # un amministratore. Prima li poteva chiamare qualunque utente connesso, che
    # poteva cosi' revocare tutti i tablet o tenere l'integrazione in ricarica.
    async_register_admin_service(
        hass, DOMAIN, SERVICE_REGISTRA_DISPOSITIVO, handle_registra, REGISTRA_SCHEMA
    )
    async_register_admin_service(
        hass, DOMAIN, SERVICE_DIMENTICA_DISPOSITIVO, handle_dimentica, DIMENTICA_SCHEMA
    )
    hass.services.async_register(
        DOMAIN, SERVICE_KEYPAD_PRESENCE, handle_presence, PRESENCE_SCHEMA
    )
