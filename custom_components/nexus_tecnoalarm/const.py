"""Costanti dell'integrazione Nexus Tecnoalarm Keypad."""

from __future__ import annotations

from homeassistant.const import Platform

DOMAIN = "nexus_tecnoalarm"
MANUFACTURER = "Nexus-T"
MODEL = "Tastiera Tecnoalarm"

PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR, Platform.SENSOR, Platform.SWITCH]

# --- Servizi ------------------------------------------------------------------
SERVICE_SEND_KEY = "send_key"
SERVICE_KEYPAD_PRESENCE = "keypad_presence"
SERVICE_REGISTRA_DISPOSITIVO = "registra_dispositivo"
SERVICE_DIMENTICA_DISPOSITIVO = "dimentica_dispositivo"

# Il tastierino che si apre da solo quando qualcuno entra. Spento di fabbrica:
# una finestra che compare da sola su un impianto d'allarme la si accende
# sapendo cosa si fa, non la si subisce dopo un aggiornamento.
CONF_TASTIERINO_PREALLARME = "tastierino_preallarme"
DEFAULT_TASTIERINO_PREALLARME = False
# L'elenco dei dispositivi abilitati: [{"id": ..., "nome": ...}]. L'identita' la
# genera il browser, l'autorizzazione sta qui, cosi' una revoca ha effetto
# subito anche su un tablet che nessuno tocchera' per mesi.
CONF_DISPOSITIVI_PREALLARME = "dispositivi_preallarme"
# Servizi notify.mobile_app_* dei kiosk (tablet a muro in modalita' kiosk della Companion)
# da svegliare, dallo screensaver e dallo standby, quando parte il tempo di ingresso (la
# scheda apre da sola il tastierino) e quando scatta l'allarme. Stesso meccanismo del
# videocitofono. Vuota = nessuna sveglia. Vedi kiosk.py.
CONF_KIOSK_TARGETS = "kiosk_targets"
# Il message-comando che la Companion iOS in kiosk interpreta per togliere lo screensaver,
# e l'anti-raffica (una sola sveglia per tempo di ingresso).
KIOSK_HIDE_MESSAGE = "kiosk_hide_screensaver"
KIOSK_DEBOUNCE_SEC = 12
# Notifica di risveglio agli stessi kiosk (dalla 2.12.0), al tempo di ingresso e all'allarme:
# il solo comando non accende lo schermo di un iPad in standby, una notifica si'. Cosi' la
# pagina si sveglia, mostra il tastierino e suona. Si cancella quando ingresso e allarme
# sono finiti.
KIOSK_WAKE_TAG = "nexus_tecnoalarm_sveglia"
KIOSK_WAKE_CHANNEL = "Risveglio tablet"
KIOSK_WAKE_INGRESSO = ("\U0001F6A8 Antifurto inserito", "Tempo di ingresso in corso.")
KIOSK_WAKE_ALLARME = ("\U0001F6A8 Allarme", "Allarme in corso.")

# Avviso sonoro del tempo di ingresso: notifica con suono ai dispositivi scelti (il tablet
# a muro vicino alla porta), per avvisare che l'antifurto e' inserito. Lista SEPARATA dai
# kiosk e INDIPENDENTE dal tastierino automatico (ci va il tablet). iOS: suono + notifica
# critica (come il videocitofono), `default` = suono di sistema; Android: canale dedicato,
# suono scelto dall'utente. La notifica si cancella al disinserimento, si lascia all'allarme.
CONF_ENTRY_NOTIFY_TARGETS = "entry_notify_targets"
CONF_ENTRY_IOS_CRITICAL = "entry_ios_critical"
CONF_ENTRY_IOS_VOLUME = "entry_ios_volume"
CONF_ENTRY_IOS_SOUND = "entry_ios_sound"
DEFAULT_ENTRY_IOS_CRITICAL = True
DEFAULT_ENTRY_IOS_VOLUME = 1.0
DEFAULT_ENTRY_IOS_SOUND = "nexus_tempo_ingresso.wav"
ENTRY_NOTIFY_TAG = "nexus_tecnoalarm_ingresso"
ENTRY_NOTIFY_CHANNEL = "Tempo di ingresso"
ENTRY_NOTIFY_TITLE = "\U0001F6A8 Antifurto inserito"
ENTRY_NOTIFY_MESSAGE = "Tempo di ingresso in corso: disinserisci l'antifurto."
# Suoneria nella pagina (dalla 2.12.0), sui dispositivi del tastierino automatico: in Accesso
# Guidato iOS non fa suonare le notifiche. Tempo di ingresso = lo stesso file del suono iOS
# dell'avviso; allarme = file fisso. I due suoni sono inclusi (www/suoni/, serviti sotto
# CARD_URL_BASE); un nome diverso nell'opzione e' un file dell'utente in /config/www (/local).
SUONO_ALLARME_PAGINA = "nexus_allarme.wav"
CARTELLA_SUONI = "suoni"
SUONI_INCLUSI = frozenset({DEFAULT_ENTRY_IOS_SOUND, SUONO_ALLARME_PAGINA})

ATTR_DISPOSITIVO_ID = "dispositivo_id"
ATTR_DISPOSITIVO_NOME = "nome"
ATTR_KEY_CODE = "code"
ATTR_ENTRY_ID = "entry_id"

# --- Configurazione -----------------------------------------------------------
CONF_HOST = "host"
CONF_PORT = "port"
CONF_TOKEN = "token"
CONF_USE_TLS = "use_tls"
CONF_VERIFY_SSL = "verify_ssl"

CONF_PRESENCE_WINDOW = "presence_window"
CONF_PING_INTERVAL = "ping_interval"
CONF_ON_DEMAND = "on_demand"
CONF_MAX_BACKOFF = "max_backoff"

DEFAULT_NAME = "Tecnoalarm"
DEFAULT_PORT = 443
DEFAULT_USE_TLS = True
# Il certificato del proxy Caddy interno e' auto-firmato: la verifica va
# lasciata spenta salvo installazioni con certificato valido.
DEFAULT_VERIFY_SSL = False

DEFAULT_PRESENCE_WINDOW = 15
DEFAULT_PING_INTERVAL = 5
DEFAULT_ON_DEMAND = True
DEFAULT_MAX_BACKOFF = 60

# Il gateway considera la tastiera attiva se ha ricevuto un ping negli ultimi
# 15 s (valore cablato nel nodo "Cervello AES" del flow Nexus-T). L'intervallo
# di ping deve restare sotto quella soglia con un margine, altrimenti la
# tastiera viene rilasciata fra un ping e l'altro.
GATEWAY_PRESENCE_WINDOW = 15
MAX_PING_INTERVAL = 10

# --- Protocollo WebSocket -----------------------------------------------------
WS_PATH = "/ws/tastiera"

TOPIC_AUTH = "tastiera_auth"
TOPIC_AUTH_STATUS = "tastiera_auth_status"
TOPIC_POLLING = "tastiera_polling"
TOPIC_PING = "tastiera_ping"
TOPIC_KEY = "tastiera_tasto"
TOPIC_UPDATE = "tastiera_update"

PAYLOAD_START = "start"
PAYLOAD_STOP = "stop"

# --- Timing -------------------------------------------------------------------
INITIAL_BACKOFF = 5
CONNECT_TIMEOUT = 10.0
READ_TIMEOUT = 60.0
WS_HEARTBEAT = 20.0
# Quanto attendere l'ack di autenticazione durante il test di configurazione.
AUTH_TIMEOUT = 10.0

# --- Entita' ------------------------------------------------------------------
# NON cambiare: e' l'unique_id storico della versione YAML. Mantenerlo fa si'
# che il registro entita' riconosca la stessa entita', quindi entity_id e
# cronologia sopravvivono all'aggiornamento e le card gia' in dashboard
# continuano a funzionare.
LEGACY_SENSOR_UNIQUE_ID = "nexus_tecnoalarm_kpad_01"
LEGACY_SENSOR_NAME = "Nexus Tecnoalarm Keypad"

KEY_CONNECTION = "connection"
KEY_TASTIERA = "tastiera_remota"

# --- Frontend -----------------------------------------------------------------
CARD_URL_BASE = "/nexus_tecnoalarm_local"
CARD_FILENAME = "nexus-tecnoalarm-card.js"
CARD_ALLARME_FILENAME = "nexus-tecnoalarm-allarme.js"
# Il guardiano del preallarme: non e' una card e non va fra le risorse Lovelace.
# Lo carica il frontend su ogni pagina, vedi `add_extra_js_url` in __init__.py.
GUARDIANO_FILENAME = "nexus-tecnoalarm-guardiano.js"
# Le card servite dall'integrazione, ognuna registrata come risorsa a se'.
CARD_FILES = (CARD_FILENAME, CARD_ALLARME_FILENAME)

# --- Scheda allarme -----------------------------------------------------------
# Il dispositivo su cui il gateway Nexus-T pubblica via MQTT discovery tutte le
# entita' dell'antifurto. L'identificativo e' cablato nel flow ed e' lo stesso
# su ogni gateway: vale finche' c'e' un gateway solo per Home Assistant.
IDENTIFICATIVO_CENTRALE = ("mqtt", "tecnoalarm_gateway")
# Il dispositivo del gateway stesso: e' l'unico che porta `sw_version`, e quella
# versione decide che cosa la scheda puo' dire senza mentire.
IDENTIFICATIVO_GATEWAY = ("mqtt", "nexus_t_gateway")
NOME_DISPOSITIVO_CENTRALE = "Centrale Tecnoalarm"
TOPIC_RIFIUTO = "tecnoalarm/programma/+/rifiuto"

# L'evento con cui l'integrazione racconta a Home Assistant un comando che il
# gateway non ha eseguito. Esiste per le automazioni: senza, chi vuole far
# parlare un altoparlante dovrebbe mettersi in ascolto dell'argomento MQTT e
# conoscere la forma dei topic del gateway, che non e' materia sua.
EVENTO_RIFIUTO = "nexus_tecnoalarm_comando_rifiutato"

KEY_MAPPA = "mappa_allarme"
# Attributo con cui la scheda allarme riconosce il sensore giusto, e con cui
# la tastiera lo scarta: entrambi hanno un attributo 'programmi'.
RUOLO_MAPPA = "mappa_allarme"

STATE_DISCONNECTED = "Disconnesso"
