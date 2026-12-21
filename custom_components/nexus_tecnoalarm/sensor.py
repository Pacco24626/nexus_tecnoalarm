"""Sensore del display della tastiera.

Lo stato e' la riga 1 del display; il resto del payload del gateway finisce
negli attributi, che sono cio' che la card legge per disegnare LED e programmi.
"""

from __future__ import annotations

import logging
import os
from typing import Any
from urllib.parse import quote

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import MATCH_ALL
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .allarme import MappaAllarme
from .const import (
    CARD_URL_BASE,
    CARTELLA_SUONI,
    CONF_DISPOSITIVI_PREALLARME,
    CONF_ENTRY_IOS_SOUND,
    CONF_TASTIERINO_PREALLARME,
    DEFAULT_ENTRY_IOS_SOUND,
    DEFAULT_TASTIERINO_PREALLARME,
    DOMAIN,
    KEY_MAPPA,
    KEY_TASTIERA,
    LEGACY_SENSOR_NAME,
    LEGACY_SENSOR_UNIQUE_ID,
    MANUFACTURER,
    MODEL,
    RUOLO_MAPPA,
    SUONI_INCLUSI,
    SUONO_ALLARME_PAGINA,
)
from .dispositivi import identificativi
from .entity import KeypadEntity
from .gateway import KeypadGateway
from .mappa import GATEWAY_INGRESSO, almeno_versione

_LOGGER = logging.getLogger(__name__)


def nome_suono(nome: object, predefinito: str) -> str:
    """Il file suono di un'opzione iOS.

    Se vale «default» (suono di sistema, che una pagina non puo' suonare), se e'
    vuoto o se contiene un percorso, vale il file predefinito.
    """
    testo = str(nome or "").strip()
    if not testo or testo.lower() == "default" or "/" in testo or "\\" in testo or ".." in testo:
        testo = predefinito
    return testo


def suono_pagina(nome: object, predefinito: str, in_www: bool | None = None) -> str:
    """Indirizzo del file suono per la pagina.

    I suoni inclusi si servono dall'integrazione; un nome diverso e' un file
    dell'utente in /config/www (/local). `in_www` False vuol dire che quel file
    all'avvio non c'era (per esempio un suono importato solo nella app
    Companion): la pagina usa il predefinito invece di restare muta su un
    indirizzo che non risponde.
    """
    testo = nome_suono(nome, predefinito)
    if testo not in SUONI_INCLUSI and in_www is False:
        testo = predefinito
    if testo in SUONI_INCLUSI:
        return f"{CARD_URL_BASE}/{CARTELLA_SUONI}/{testo}"
    return "/local/" + quote(testo)


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    gateway: KeypadGateway = hass.data[DOMAIN][entry.entry_id]
    # Il suono del tempo di ingresso scelto dall'utente: se non e' fra quelli
    # inclusi deve stare in /config/www. Si guarda qui, una volta (cambiare le
    # opzioni ricarica l'integrazione); il disco si legge fuori dal ciclo eventi.
    opzioni = {**entry.data, **entry.options}
    nome = nome_suono(opzioni.get(CONF_ENTRY_IOS_SOUND), DEFAULT_ENTRY_IOS_SOUND)
    in_www: bool | None = None
    if nome not in SUONI_INCLUSI:
        try:
            c_e = await hass.async_add_executor_job(os.path.isfile, hass.config.path("www", nome))
        except OSError:
            c_e = True  # non si sa: si lascia l'indirizzo dell'utente
        in_www = c_e and _local_servita(hass)
        # L'avviso solo a chi la suoneria in pagina la usa: con il suono importato solo nella
        # app Companion, per la notifica, va tutto bene.
        if not in_www and opzioni.get(CONF_TASTIERINO_PREALLARME, DEFAULT_TASTIERINO_PREALLARME) \
                and opzioni.get(CONF_DISPOSITIVI_PREALLARME):
            if c_e:
                _LOGGER.warning(
                    "Il suono del tempo di ingresso %s e' in /config/www, ma Home Assistant serve "
                    "quella cartella solo se c'era all'avvio: riavvia Home Assistant. Intanto la "
                    "suoneria dei tablet usa il suono incluso (%s)", nome, DEFAULT_ENTRY_IOS_SOUND,
                )
            else:
                _LOGGER.warning(
                    "Il suono del tempo di ingresso %s non e' in /config/www: la suoneria dei "
                    "tablet usa il suono incluso (%s). Se lo copi dopo, ricarica l'integrazione o "
                    "riavvia Home Assistant", nome, DEFAULT_ENTRY_IOS_SOUND,
                )
    async_add_entities([KeypadDisplaySensor(gateway), MappaAllarmeSensor(gateway, in_www)])


def _local_servita(hass: HomeAssistant) -> bool:
    """/local (la cartella www) e' servita? Home Assistant la registra all'avvio, e solo se la
    cartella c'era gia': creata dopo, risponde dal riavvio successivo."""
    try:
        rotte = {getattr(r, "canonical", None) for r in hass.http.app.router.resources()}
    except Exception:  # noqa: BLE001 - struttura interna diversa: non si toglie niente
        return True
    # Senza nemmeno /static (le cartelle del frontend stesso) l'elenco non e' quello atteso.
    return "/local" in rotte or "/static" not in rotte


class KeypadDisplaySensor(KeypadEntity, SensorEntity):
    """Display LCD e diagnostica della tastiera."""

    # Il payload cambia a ogni polling e non ha alcun valore storico: senza
    # questo, con la tastiera in vista si scriverebbe nel database in
    # continuazione. Lo stato resta registrato, gli attributi no.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    _attr_icon = "mdi:security"
    # Nome e unique_id sono quelli della versione YAML: cosi' il registro
    # riconosce la stessa entita' e sia entity_id sia cronologia sopravvivono
    # all'aggiornamento, lasciando intatte le card gia' in dashboard.
    _attr_name = LEGACY_SENSOR_NAME
    _attr_has_entity_name = False

    def __init__(self, gateway: KeypadGateway) -> None:
        super().__init__(gateway, LEGACY_SENSOR_UNIQUE_ID)

    @property
    def available(self) -> bool:
        return self.gateway.connected

    @property
    def native_value(self) -> str | None:
        return self.gateway.display

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self.gateway.attributes


class MappaAllarmeSensor(SensorEntity):
    """La struttura dell'antifurto, per la scheda allarme che la disegna da sola.

    Lo stato e' il numero di elementi mappati; negli attributi ci sono
    programmi, zone e telecomandi in ordine di programmazione, e l'ultimo
    rifiuto del gateway per ciascun programma. Perche' serva un sensore invece
    di lasciar fare tutto alla card, lo spiega allarme.py.
    """

    _attr_should_poll = False
    _attr_has_entity_name = True
    _attr_name = "Mappa allarme"
    _attr_icon = "mdi:shield-home-outline"
    # Struttura e rifiuti non hanno valore storico.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, gateway: KeypadGateway, suono_in_www: bool | None = None) -> None:
        self._mappa: MappaAllarme | None = None
        # Il suono del tempo di ingresso dell'utente c'e' in /config/www? (None:
        # e' uno di quelli inclusi, non serve guardare). Vedi suono_pagina.
        self._suono_in_www = suono_in_www
        self._interruttore: str | None = None
        # La voce di configurazione serve per le opzioni del tastierino
        # automatico: cambiarle ricarica l'integrazione, quindi il sensore
        # rinasce e le rilegge da se'.
        self._entry = gateway.entry
        self._attr_unique_id = f"{gateway.entry.entry_id}_{KEY_MAPPA}"
        # Stesso dispositivo delle entita' della tastiera. Non si eredita da
        # KeypadEntity perche' quella si ridisegna a ogni polling della
        # tastiera, che con la mappa non c'entra.
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, gateway.entry.entry_id)},
            name=gateway.entry.title,
            manufacturer=MANUFACTURER,
            model=MODEL,
            configuration_url=f"https://{gateway.host}",
        )

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self._mappa = MappaAllarme(self.hass)
        self.async_on_remove(self._mappa.async_add_listener(self.async_write_ha_state))
        self._mappa.async_start()
        self.async_on_remove(self._mappa.async_stop)

        # L'interruttore della tastiera nasce con la sua piattaforma, che puo'
        # essere pronta dopo di noi, e l'utente lo puo' rinominare quando vuole.
        # La mappa si riscrive quando il suo identificativo compare o cambia:
        # senza questo l'attributo arriverebbe solo al primo cambiamento vero
        # dell'impianto, perche' nascere un interruttore la mappa non la tocca.
        self._interruttore = self._cerca_interruttore()
        self.async_on_remove(
            self.hass.bus.async_listen(
                er.EVENT_ENTITY_REGISTRY_UPDATED, self._su_registro_interruttore
            )
        )

    @property
    def native_value(self) -> int | None:
        if self._mappa is None:
            return None
        mappa = self._mappa.mappa
        return len(mappa["programmi"]) + len(mappa["zone"]) + len(mappa["telecomandi"])

    @property
    def _tastierino(self) -> dict[str, Any]:
        """Le chiavi del tastierino automatico e della suoneria, per il guardiano.

        Gli identificativi e non i nomi: alla scheda servono per sapere se
        questo dispositivo e' fra gli abilitati, e pubblicare in un attributo
        di stato come il cliente ha chiamato le stanze di casa sua non serve a
        nessuno.
        """
        opzioni = {**self._entry.data, **self._entry.options}
        return {
            CONF_TASTIERINO_PREALLARME: bool(
                opzioni.get(CONF_TASTIERINO_PREALLARME, DEFAULT_TASTIERINO_PREALLARME)
            ),
            CONF_DISPOSITIVI_PREALLARME: identificativi(
                opzioni.get(CONF_DISPOSITIVI_PREALLARME)
            ),
            # La suoneria della pagina sugli stessi dispositivi (dalla 2.12.0).
            "suono_ingresso": suono_pagina(
                opzioni.get(CONF_ENTRY_IOS_SOUND), DEFAULT_ENTRY_IOS_SOUND, self._suono_in_www
            ),
            "suono_allarme": suono_pagina(SUONO_ALLARME_PAGINA, SUONO_ALLARME_PAGINA),
            # Versione del guardiano che Home Assistant fa caricare adesso: una pagina aperta
            # prima di un aggiornamento ne ha un'altra e si ricarica da sola (dalla 2.12.0).
            "guardiano_v": (
                (self.hass.data.get(DOMAIN) or {}).get("guardiano_v") if self.hass else None
            ),
        }

    def _cerca_interruttore(self) -> str | None:
        """L'entity_id dell'interruttore della tastiera remota, dal registro.

        Non lo decide l'integrazione: lo assegna Home Assistant e l'utente lo
        puo' cambiare, quindi si chiede al registro invece di ricostruirlo
        dall'unique_id.
        """
        if self.hass is None:
            return None
        return er.async_get(self.hass).async_get_entity_id(
            "switch", DOMAIN, f"{self._entry.entry_id}_{KEY_TASTIERA}"
        )

    @callback
    def _su_registro_interruttore(self, event: Event) -> None:
        entita = event.data.get("entity_id") or ""
        if not entita.startswith("switch.") and entita != (self._interruttore or ""):
            return
        trovato = self._cerca_interruttore()
        if trovato != self._interruttore:
            self._interruttore = trovato
            self.async_write_ha_state()

    @property
    def _interruttori(self) -> dict[str, Any]:
        """Dove sta l'interruttore della tastiera remota, per la scheda allarme.

        Se non c'e' - entita' disabilitata, o registro non ancora pronto - la
        chiave manca e la scheda non disegna la riga, invece di offrire un
        pulsante che comanda un'entita' inventata.
        """
        return {"interruttore_tastiera": self._interruttore} if self._interruttore else {}

    @property
    def _gateway(self) -> dict[str, Any]:
        """Che cosa sa fare il gateway che abbiamo davanti.

        Si pubblica la **capacita'** e non solo il numero: la regola «dalla
        0.8.59 `pending` e' l'ingresso» sta scritta in un posto solo, in
        `mappa.almeno_versione`, e la scheda e il guardiano leggono un si'/no.
        Due file JavaScript che confrontano versioni per conto loro sarebbero
        due posti dove sbagliarla. Il numero viaggia lo stesso, perche' in
        diagnosi serve sapere con chi si sta parlando.
        """
        versione = self._mappa.versione_gateway if self._mappa is not None else None
        return {
            "versione_gateway": versione,
            "ingresso_distinto": almeno_versione(versione, GATEWAY_INGRESSO),
        }

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        if self._mappa is None:
            return {
                "ruolo": RUOLO_MAPPA,
                **self._tastierino,
                **self._gateway,
                **self._interruttori,
            }
        return {
            "ruolo": RUOLO_MAPPA,
            **self._mappa.mappa,
            "rifiuti": self._mappa.rifiuti,
            **self._tastierino,
            **self._gateway,
            **self._interruttori,
        }
