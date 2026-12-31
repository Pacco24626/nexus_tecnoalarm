"""Prove a tavolino della mappa della centrale.

Stesso stile di test_presence.py: si importa il modulo puro direttamente, senza
Home Assistant, e si esce con codice diverso da zero al primo errore.
"""

import os
import sys

sys.path.insert(
    0,
    os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "custom_components", "nexus_tecnoalarm")
    ),
)

try:
    from mappa import (
        GATEWAY_INGRESSO,
        Candidato,
        Voce,
        almeno_versione,
        classifica,
        con_rifiuto,
        domini_di,
        mappa_vuota,
        numero_da_topic,
        pulisci_rifiuto,
        scegli_centrale,
    )
except ImportError as errore:
    print(f"Errore di importazione: {errore}")
    sys.exit(1)

DISPOSITIVO = ("Centrale Tecnoalarm",)

esiti = []


def verifica(nome, condizione, dettaglio=""):
    esiti.append((nome, bool(condizione), dettaglio))


# --- 1. ordine numerico ------------------------------------------------------
voci = [Voce(f"binary_sensor.z{n}", f"tec_z_{n}_v30", None, f"Zona {n}") for n in (10, 2, 1)]
mappa = classifica(voci, DISPOSITIVO)
ordine = [z["numero"] for z in mappa["zone"]]
verifica("zone in ordine numerico, non alfabetico", ordine == [1, 2, 10], ordine)

# --- 2. smistamento ----------------------------------------------------------
voci = [
    Voce("alarm_control_panel.totale", "tec_p_1_v30", None, "Totale"),
    Voce("switch.luce_esterna", "tec_t_1_v30", None, "Luce Esterna"),
    Voce("binary_sensor.porta", "tec_z_1_v30", None, "Porta Ingresso"),
    Voce("binary_sensor.allarme", "tec_gen_alarm_v30", None, "Allarme Generale Centrale"),
    Voce("sensor.nexus_tecnoalarm_keypad", "nexus_tecnoalarm_kpad_01", None, "Keypad"),
]
mappa = classifica(voci, DISPOSITIVO)
conteggi = (len(mappa["programmi"]), len(mappa["zone"]), len(mappa["telecomandi"]))
verifica("un programma, una zona, un telecomando", conteggi == (1, 1, 1), conteggi)
verifica(
    "allarme generale riconosciuto e tenuto fuori dalle zone",
    mappa["allarme_generale"] == "binary_sensor.allarme"
    and all(z["entity_id"] != "binary_sensor.allarme" for z in mappa["zone"]),
    mappa["allarme_generale"],
)
tutte = [e["entity_id"] for s in ("programmi", "zone", "telecomandi") for e in mappa[s]]
verifica("entita' con unique_id estraneo ignorate", "sensor.nexus_tecnoalarm_keypad" not in tutte, tutte)
verifica("dispositivo trovato", mappa["dispositivo_trovato"] is True)

# --- 3. disabilitate ---------------------------------------------------------
voci = [
    Voce("binary_sensor.z1", "tec_z_1_v30", None, "Zona uno"),
    Voce("binary_sensor.z2", "tec_z_2_v30", None, "Zona due", disabilitata=True),
]
mappa = classifica(voci, DISPOSITIVO)
verifica("le entita' disabilitate restano fuori", [z["numero"] for z in mappa["zone"]] == [1])

# --- 4. nomi -----------------------------------------------------------------
casi = [
    (Voce("a", "tec_z_1_v30", "Finestra Bagno Notte", "Finestra bagno"), "Finestra Bagno Notte",
     "vince il nome dato dall'utente"),
    (Voce("b", "tec_z_2_v30", None, "Centrale Tecnoalarm Porta Ingresso"), "Porta Ingresso",
     "il prefisso del dispositivo si toglie"),
    (Voce("c", "tec_t_3_v30", "centrale tecnoalarm Luce", None), "Luce",
     "il prefisso si toglie anche con maiuscole diverse"),
    (Voce("d", "tec_z_7_v30", None, None), "Zona 7",
     "senza nomi resta un nome generico con il numero"),
    (Voce("e", "tec_p_4_v30", "   ", "Test"), "Test",
     "un nome utente vuoto non conta"),
]
for voce, atteso, descrizione in casi:
    mappa = classifica([voce], DISPOSITIVO)
    elementi = mappa["zone"] + mappa["programmi"] + mappa["telecomandi"]
    ottenuto = elementi[0]["nome"] if elementi else None
    verifica(f"nome: {descrizione}", ottenuto == atteso, f"{ottenuto!r} invece di {atteso!r}")

# --- 5. senza allarme generale -----------------------------------------------
mappa = classifica([Voce("binary_sensor.z1", "tec_z_1_v30", None, "Z")], DISPOSITIVO)
verifica("senza allarme generale la chiave vale None", mappa["allarme_generale"] is None)
verifica("mappa vuota: dispositivo non trovato", mappa_vuota()["dispositivo_trovato"] is False)

# --- 5-bis. azzeramento delle memorie (gateway V0.8.55) ----------------------
# Le due entita' stanno sul dispositivo della centrale ma non seguono lo schema
# numerato: senza un ramo loro il filtro le scarterebbe in silenzio, e la card
# non avrebbe modo di trovarle.
voci = [
    Voce("binary_sensor.z1", "tec_z_1_v30", None, "Zona 1"),
    Voce("button.azzera", "tec_azzera_memorie", None, "Azzera memorie di allarme"),
    Voce("binary_sensor.memorie", "tec_memorie", None, "Memorie di allarme"),
]
mappa = classifica(voci, DISPOSITIVO)
verifica(
    "pulsante e spia delle memorie riconosciuti",
    mappa["azzera_memorie"] == "button.azzera" and mappa["memorie"] == "binary_sensor.memorie",
    (mappa["azzera_memorie"], mappa["memorie"]),
)
verifica(
    "la spia delle memorie non finisce fra le zone",
    [z["entity_id"] for z in mappa["zone"]] == ["binary_sensor.z1"],
    mappa["zone"],
)
mappa = classifica([Voce("binary_sensor.z1", "tec_z_1_v30", None, "Z")], DISPOSITIVO)
verifica(
    "gateway senza azzeramento: le due chiavi ci sono e valgono None",
    mappa["azzera_memorie"] is None and mappa["memorie"] is None,
)
vuota = mappa_vuota()
verifica(
    "mappa vuota: le due chiavi ci sono lo stesso",
    "azzera_memorie" in vuota and "memorie" in vuota
    and vuota["azzera_memorie"] is None and vuota["memorie"] is None,
    sorted(vuota),
)
mappa = classifica(
    [Voce("button.azzera", "tec_azzera_memorie", None, "Azzera", disabilitata=True)], DISPOSITIVO
)
verifica("pulsante disabilitato: resta fuori dalla mappa", mappa["azzera_memorie"] is None)

# --- 5-quater. interruttore di scavalco (gateway V0.8.55) --------------------
# Serve a non restare chiusi fuori quando una zona si guasta aperta. Come le
# altre entita' singole non segue lo schema numerato: senza un ramo suo la
# scheda non avrebbe modo di trovarlo.
mappa = classifica(
    [
        Voce("binary_sensor.z1", "tec_z_1_v30", None, "Zona 1"),
        Voce("switch.consenti", "tec_consenti_zone_aperte", None,
             "Consenti inserimento con zone aperte"),
    ],
    DISPOSITIVO,
)
verifica(
    "interruttore di scavalco riconosciuto",
    mappa["consenti_zone_aperte"] == "switch.consenti",
    mappa.get("consenti_zone_aperte"),
)
verifica(
    "lo scavalco non finisce fra i telecomandi",
    mappa["telecomandi"] == [],
    mappa["telecomandi"],
)
mappa = classifica([Voce("binary_sensor.z1", "tec_z_1_v30", None, "Z")], DISPOSITIVO)
verifica(
    "gateway senza scavalco: la chiave c'e' e vale None",
    "consenti_zone_aperte" in mappa and mappa["consenti_zone_aperte"] is None,
)
verifica(
    "mappa vuota: la chiave dello scavalco c'e' lo stesso",
    mappa_vuota()["consenti_zone_aperte"] is None,
)
mappa = classifica(
    [Voce("switch.consenti", "tec_consenti_zone_aperte", None, "Consenti", disabilitata=True)],
    DISPOSITIVO,
)
verifica("scavalco disabilitato: resta fuori", mappa["consenti_zone_aperte"] is None)

# --- 5-ter. spia «zone aperte» per programma (gateway V0.8.55) ---------------
# Anche questo identificativo sta fuori dallo schema numerato, e la spia va
# agganciata al programma giusto: appesa a quello sbagliato direbbe all'utente
# che e' aperta una zona che non lo e'.
voci = [
    # Volutamente in disordine, con la spia del 2 prima del programma 2:
    # l'aggancio non deve dipendere dall'ordine del registro.
    Voce("binary_sensor.zoneap2", "tec_p_2_zoneap", None, "Notte zone aperte"),
    Voce("alarm_control_panel.notte", "tec_p_2_v30", None, "Notte"),
    Voce("alarm_control_panel.totale", "tec_p_1_v30", None, "Totale"),
    Voce("binary_sensor.zoneap1", "tec_p_1_zoneap", None, "Totale zone aperte"),
    Voce("binary_sensor.z1", "tec_z_1_v30", None, "Zona 1"),
]
mappa = classifica(voci, DISPOSITIVO)
programmi = mappa["programmi"]
verifica("la spia non diventa un programma in piu'", len(programmi) == 2, len(programmi))
verifica(
    "programma 1: la sua spia, non quella del 2",
    programmi[0]["zone_aperte"] == "binary_sensor.zoneap1",
    programmi[0].get("zone_aperte"),
)
verifica(
    "programma 2: agganciata anche se arrivata prima",
    programmi[1]["zone_aperte"] == "binary_sensor.zoneap2",
    programmi[1].get("zone_aperte"),
)
verifica(
    "la spia non finisce fra le zone",
    [z["entity_id"] for z in mappa["zone"]] == ["binary_sensor.z1"],
    mappa["zone"],
)

# Gateway precedente alla V0.8.55: la chiave c'e' comunque, a None. La scheda
# distingue «nessuna spia» da «spia che non risponde», e senza la chiave
# leggerebbe lo stesso valore nei due casi.
mappa = classifica([Voce("alarm_control_panel.totale", "tec_p_1_v30", None, "Totale")], DISPOSITIVO)
verifica(
    "gateway senza la spia: la chiave c'e' e vale None",
    "zone_aperte" in mappa["programmi"][0] and mappa["programmi"][0]["zone_aperte"] is None,
    mappa["programmi"][0],
)

# Una spia orfana: il numero non corrisponde a nessun programma pubblicato.
mappa = classifica(
    [
        Voce("alarm_control_panel.totale", "tec_p_1_v30", None, "Totale"),
        Voce("binary_sensor.zoneap7", "tec_p_7_zoneap", None, "Spia 7"),
    ],
    DISPOSITIVO,
)
verifica(
    "spia senza il suo programma: ignorata",
    len(mappa["programmi"]) == 1 and mappa["programmi"][0]["zone_aperte"] is None,
    mappa["programmi"],
)

# Disabilitata dall'utente: niente spia, come per ogni altra entita'.
mappa = classifica(
    [
        Voce("alarm_control_panel.totale", "tec_p_1_v30", None, "Totale"),
        Voce("binary_sensor.zoneap1", "tec_p_1_zoneap", None, "Spia", disabilitata=True),
    ],
    DISPOSITIVO,
)
verifica("spia disabilitata: resta fuori dalla mappa", mappa["programmi"][0]["zone_aperte"] is None)

# Identificativi somiglianti che non sono la spia di un programma.
mappa = classifica(
    [
        Voce("alarm_control_panel.totale", "tec_p_1_v30", None, "Totale"),
        Voce("binary_sensor.a", "tec_z_1_zoneap", None, "Zona con coda strana"),
        Voce("binary_sensor.b", "tec_p_1_zoneaperte", None, "Coda diversa"),
    ],
    DISPOSITIVO,
)
verifica(
    "identificativi somiglianti: scartati",
    mappa["programmi"][0]["zone_aperte"] is None,
    mappa["programmi"][0],
)

# --- 5-quinquies. area e piano delle zone ------------------------------------
# Li risolve il lato server e li mette nella mappa: una card gira con i permessi
# di chi la guarda, e sul tablet di casa il registro delle aree non lo vede.
mappa = classifica(
    [
        Voce("binary_sensor.z1", "tec_z_1_v30", None, "Finestra cucina",
             area="Cucina", piano="Piano Terra"),
        Voce("binary_sensor.z2", "tec_z_2_v30", None, "Guasto PdC"),
        Voce("alarm_control_panel.p1", "tec_p_1_v30", None, "Totale",
             area="Salotto", piano="Piano Terra"),
        Voce("switch.t1", "tec_t_1_v30", None, "Luce", area="Salotto"),
    ],
    DISPOSITIVO,
)
verifica(
    "la zona porta area e piano",
    mappa["zone"][0]["area"] == "Cucina" and mappa["zone"][0]["piano"] == "Piano Terra",
    mappa["zone"][0],
)
verifica(
    "zona senza area: le chiavi ci sono e valgono None",
    mappa["zone"][1]["area"] is None and mappa["zone"][1]["piano"] is None,
    mappa["zone"][1],
)
# Programmi e telecomandi non si raggruppano: portarsi dietro area e piano
# vorrebbe dire gonfiare un attributo di stato con un dato che nessuno legge.
verifica(
    "i programmi non portano l'area",
    "area" not in mappa["programmi"][0] and "piano" not in mappa["programmi"][0],
    sorted(mappa["programmi"][0]),
)
verifica(
    "i telecomandi non portano l'area",
    "area" not in mappa["telecomandi"][0],
    sorted(mappa["telecomandi"][0]),
)

# --- 6. la centrale piu' grande ----------------------------------------------
# Una TP20-440 arriva a 440 zone. Le voci arrivano nell'ordine del registro,
# che non e' quello di programmazione.
voci = [Voce(f"binary_sensor.z{n}", f"tec_z_{n}_v30", None, None) for n in range(440, 0, -1)]
mappa = classifica(voci, DISPOSITIVO)
numeri = [z["numero"] for z in mappa["zone"]]
verifica("440 zone, tutte e in ordine", numeri == list(range(1, 441)), f"{len(numeri)} zone")

# --- 7. topic del rifiuto ----------------------------------------------------
verifica("numero dal topic", numero_da_topic("tecnoalarm/programma/2/rifiuto") == 2)
verifica("topic estraneo -> None", numero_da_topic("tecnoalarm/programma/2/set") is None)
verifica("topic assente -> None", numero_da_topic(None) is None)

# --- 8. pulizia del rifiuto --------------------------------------------------
grezzo = {
    "esito": "codice_errato",
    "programma": 2,
    "nome": "Notte",
    "azione": "DISARM",
    "ts": 1789074226818,
    "iniettato": "<script>",
}
pulito = pulisci_rifiuto(grezzo)
verifica("i campi estranei si scartano", pulito is not None and "iniettato" not in pulito, pulito)
verifica("ts resta intero", pulito is not None and pulito.get("ts") == 1789074226818, pulito)
verifica("senza esito il rifiuto si scarta", pulisci_rifiuto({"programma": 1, "ts": 5}) is None)
verifica("esito vuoto si scarta", pulisci_rifiuto({"esito": "  "}) is None)
verifica("un booleano non vale come numero",
         "programma" not in (pulisci_rifiuto({"esito": "x", "programma": True}) or {}))
verifica("un payload che non e' un dizionario si scarta", pulisci_rifiuto(["esito"]) is None)

# --- 8-bis. i nomi delle zone nel rifiuto (modo 4 del gateway) ---------------
# Senza i nomi il messaggio direbbe solo «ci sono zone aperte», che e' la parte
# che l'utente ha gia' capito: quello che gli serve e' QUALE finestra chiudere.
pulito = pulisci_rifiuto({
    "esito": "zone_aperte", "programma": 1, "nome": "Totale", "azione": "ARM",
    "zone_aperte": ["FINESTRA CUCINA", "  FIN.BAGNO P.T.  ", "", 7, None],
    "numeri": [3, 5, "x", True],
    "ts": 1700000000000,
})
verifica(
    "i nomi delle zone passano, ripuliti",
    pulito["zone_aperte"] == ["FINESTRA CUCINA", "FIN.BAGNO P.T."],
    pulito.get("zone_aperte"),
)

# Il campo si chiamava 'zone' fino all'08/10/2026. Un gateway non aggiornato
# manda ancora quello, e i nomi devono arrivare lo stesso: il contrario
# vorrebbe dire aggiornare i due pezzi nello stesso minuto su ogni impianto.
vecchio = pulisci_rifiuto({"esito": "zone_aperte", "zone": ["FIN.STUDIO"]})
verifica(
    "gateway vecchio: 'zone' legge ancora, sotto il nome nuovo",
    vecchio["zone_aperte"] == ["FIN.STUDIO"] and "zone" not in vecchio,
    sorted(vecchio),
)
# Se arrivano tutti e due vince il nome nuovo: e' quello che il gateway
# aggiornato riempie, e il vecchio potrebbe essere un residuo.
doppio = pulisci_rifiuto({
    "esito": "zone_aperte", "zone_aperte": ["NUOVO"], "zone": ["VECCHIO"],
})
verifica("con tutti e due vince 'zone_aperte'", doppio["zone_aperte"] == ["NUOVO"],
         doppio.get("zone_aperte"))
verifica(
    "i numeri delle zone passano, solo quelli veri",
    pulito["numeri"] == [3, 5],
    pulito.get("numeri"),
)
verifica("l'esito resta quello del gateway", pulito["esito"] == "zone_aperte")

# Un rifiuto senza zone - per esempio un codice errato - non si porta dietro
# chiavi vuote: la scheda distingue «non le manda» da «non ce ne sono».
pulito = pulisci_rifiuto({"esito": "codice_errato", "programma": 2, "ts": 1})
verifica(
    "rifiuto senza zone: nessuna chiave inventata",
    "zone_aperte" not in pulito and "numeri" not in pulito,
    sorted(pulito),
)

# Una centrale grande, o un payload malevolo, non devono gonfiare un attributo
# di stato che Home Assistant riscrive a ogni aggiornamento.
pulito = pulisci_rifiuto({
    "esito": "zone_aperte",
    "zone_aperte": ["Z" * 200] + ["ZONA %d" % n for n in range(100)],
    "numeri": list(range(100)),
})
verifica("elenco dei nomi tagliato a 25", len(pulito["zone_aperte"]) == 25,
         len(pulito["zone_aperte"]))
verifica("nome lungo tagliato a 48", len(pulito["zone_aperte"][0]) == 48,
         len(pulito["zone_aperte"][0]))
verifica("elenco dei numeri tagliato a 25", len(pulito["numeri"]) == 25, len(pulito["numeri"]))

# 'zone' che non e' una lista si scarta, come ogni altro campo di forma sbagliata.
pulito = pulisci_rifiuto({
    "esito": "zone_aperte", "zone_aperte": "FINESTRA CUCINA", "numeri": 3,
})
verifica(
    "zone e numeri di forma sbagliata: scartati",
    "zone_aperte" not in pulito and "numeri" not in pulito,
    sorted(pulito),
)

# --- 8-ter. ok e messaggio (gateway V0.8.56) ---------------------------------
# Dalla 0.8.56 l'argomento porta anche i comandi riusciti. Scartare i due campi
# nuovi vorrebbe dire leggere un successo come un fallimento.
pulito = pulisci_rifiuto({
    "esito": "accettato", "programma": 2, "ok": True,
    "messaggio": "  Notte inserito  ", "ts": 5,
})
verifica("ok booleano conservato", pulito["ok"] is True, pulito.get("ok"))
verifica("messaggio conservato e ripulito",
         pulito["messaggio"] == "Notte inserito", pulito.get("messaggio"))

pulito = pulisci_rifiuto({"esito": "nessuna_risposta", "ok": False, "messaggio": "x" * 500})
verifica("ok falso resta falso", pulito["ok"] is False, pulito.get("ok"))
verifica("messaggio tagliato a 200", len(pulito["messaggio"]) == 200, len(pulito["messaggio"]))

# «Non lo so» non e' «no»: con i gateway che non mandano 'ok' la chiave non ci
# deve essere, o la scheda leggerebbe un fallimento dove non c'e' niente.
pulito = pulisci_rifiuto({"esito": "codice_errato", "ok": "si", "messaggio": "   "})
verifica(
    "ok non booleano e messaggio vuoto: scartati",
    "ok" not in pulito and "messaggio" not in pulito,
    sorted(pulito),
)
pulito = pulisci_rifiuto({"esito": "codice_errato"})
verifica("gateway vecchio: nessuna chiave inventata", "ok" not in pulito, sorted(pulito))

# --- 9. il rifiuto deve riscrivere lo stato ----------------------------------
# Home Assistant riscrive uno stato solo se gli attributi nuovi sono diversi da
# quelli del vecchio stato, di cui tiene una copia SUPERFICIALE (ReadOnlyDict).
# Qui si rifa' lo stesso confronto.
def attributi(rifiuti):
    return {"ruolo": "mappa_allarme", "rifiuti": rifiuti}


rifiuto_1 = {"esito": "codice_errato", "programma": 1, "ts": 1000}
rifiuto_2 = {"esito": "codice_errato", "programma": 1, "ts": 2000}

# Controllo: la modifica sul posto della 2.2.0 rende il confronto uguale.
# Se questa riga fallisse, la prova sotto non dimostrerebbe niente.
rifiuti = {}
vecchio_stato = dict(attributi(rifiuti))
rifiuti["1"] = rifiuto_1
verifica("controllo: modificato sul posto, HA non vede differenze",
         vecchio_stato == attributi(rifiuti))

rifiuti = {}
vecchio_stato = dict(attributi(rifiuti))
rifiuti = con_rifiuto(rifiuti, 1, rifiuto_1)
verifica("primo rifiuto: HA vede lo stato cambiato", vecchio_stato != attributi(rifiuti))

vecchio_stato = dict(attributi(rifiuti))
rifiuti = con_rifiuto(rifiuti, 1, rifiuto_2)
verifica("secondo rifiuto di fila: HA vede ancora il cambio", vecchio_stato != attributi(rifiuti))
verifica("il vecchio stato conserva il ts di prima",
         vecchio_stato["rifiuti"]["1"]["ts"] == 1000, vecchio_stato)

rifiuti = con_rifiuto(rifiuti, 3, rifiuto_1)
verifica("un altro programma non cancella il primo", set(rifiuti) == {"1", "3"}, rifiuti)

# --- 10. quale dispositivo e' la centrale (HA 2026.9) -------------------------
# Dal 2026.9 lo stesso identificativo puo' appartenere a piu' integrazioni.
mqtt = Candidato(id="dev_mqtt", domini=frozenset({"mqtt"}))
altro = Candidato(id="dev_altro", domini=frozenset({"nexus_tecnoalarm"}))
terzo = Candidato(id="aaa_terzo", domini=frozenset({"template"}))

verifica("nessun candidato: nessuna centrale", scegli_centrale([]) is None)
verifica("un solo candidato", scegli_centrale([altro]) == "dev_altro")
verifica("si preferisce il dispositivo di MQTT", scegli_centrale([terzo, altro, mqtt]) == "dev_mqtt")
verifica("senza MQTT, il primo in ordine di id",
         scegli_centrale([altro, terzo]) == "aaa_terzo")
verifica("due di MQTT: scelta stabile, non a caso",
         scegli_centrale([Candidato("b", frozenset({"mqtt"})), Candidato("a", frozenset({"mqtt"}))]) == "a")

# --- 10bis. i domini di un dispositivo, senza API deprecate ------------------
# DeviceEntry.config_entries e' deprecata e il solo accesso fa scattare l'avviso
# nel registro: si legge primary_config_entry, e la vecchia lista si guarda solo
# dove quell'attributo non esiste.
class _Voce:
    def __init__(self, domain):
        self.domain = domain


_VOCI = {"v_mqtt": _Voce("mqtt"), "v_nostra": _Voce("nexus_tecnoalarm")}


def _risolvi(voce_id):
    return _VOCI.get(voce_id)


class _Nuovo:
    """Home Assistant di oggi: una voce sola, e i gusci deprecati esplodono."""

    config_entry_id = "v_mqtt"

    @property
    def primary_config_entry(self):
        raise AssertionError("primary_config_entry e' deprecata: non va sfiorata")

    @property
    def config_entries(self):
        raise AssertionError("config_entries e' deprecata: non va sfiorata")


class _Transizione:
    """Home Assistant di mezzo: niente config_entry_id, ma la voce principale c'e'."""

    primary_config_entry = "v_mqtt"

    @property
    def config_entries(self):
        raise AssertionError("con la voce principale, la lista non serve")


class _Vecchio:
    """Home Assistant precedente: solo la lista."""

    config_entries = ["v_mqtt", "v_nostra", "v_sconosciuta"]


class _Spoglio:
    """Niente di niente."""


verifica("si legge config_entry_id",
         domini_di(_Nuovo(), _risolvi) == frozenset({"mqtt"}))
verifica("i gusci deprecati NON vengono sfiorati",
         domini_di(_Nuovo(), _risolvi) == frozenset({"mqtt"}))
verifica("senza config_entry_id si usa la voce principale",
         domini_di(_Transizione(), _risolvi) == frozenset({"mqtt"}))
verifica("senza nessuna delle due si ricade sulla lista",
         domini_di(_Vecchio(), _risolvi) == frozenset({"mqtt", "nexus_tecnoalarm"}),
         domini_di(_Vecchio(), _risolvi))
verifica("una voce che non esiste piu' non conta",
         "v_sconosciuta" not in domini_di(_Vecchio(), _risolvi))
verifica("dispositivo senza voci: nessun dominio",
         domini_di(_Spoglio(), _risolvi) == frozenset())
verifica("la centrale si sceglie lo stesso con i domini cosi' letti",
         scegli_centrale([Candidato("dev", domini_di(_Nuovo(), _risolvi))]) == "dev")

# --- esito -------------------------------------------------------------------
# --- 12. la versione del gateway decide cosa la scheda puo' dire -------------
print("\n12. Confronto fra versioni del gateway")

verifica(
    "la soglia e' quella da cui 'pending' e' l'ingresso",
    GATEWAY_INGRESSO == "0.8.59",
    GATEWAY_INGRESSO,
)
for versione, atteso in [
    ("0.8.59", True),
    ("0.8.60", True),
    ("0.9.0", True),
    ("1.0.0", True),
    ("0.8.58", False),
    ("0.8.52", False),
    ("0.7.1", False),
    # Il confronto e' per numero e non per testo: «0.8.6» e' PRIMA di «0.8.59»,
    # mentre in ordine alfabetico verrebbe dopo.
    ("0.8.6", False),
    ("0.8.590", True),
    # Piu' pezzi del necessario: conta cio' che si confronta.
    ("0.8.59.1", True),
    # Meno pezzi: non si indovina.
    ("0.8", False),
    # Code non numeriche: si leggono le cifre in testa.
    ("0.8.59-beta", True),
    ("0.8.58-beta", False),
    # Tutto cio' che non e' una versione vale «vecchio», che e' il verso prudente.
    ("", False),
    ("boh", False),
    # Il gateway pubblica esattamente questa stringa quando non ha ancora letto
    # la propria configurazione (V0.8.60, 10 s dopo l'avvio contro 100 ms della
    # lettura: in pratica non capita, ma se capita dura mezz'ora). Vale
    # «vecchio», che e' anche la verita': un gateway che non ha letto la
    # configurazione non sta facendo niente di cio' che la scheda si aspetta.
    ("sconosciuta", False),
    ("v0.8.59", False),
    (None, False),
    (859, False),
    (["0.8.59"], False),
]:
    verifica(
        f"{versione!r} >= {GATEWAY_INGRESSO}: {atteso}",
        almeno_versione(versione, GATEWAY_INGRESSO) is atteso,
        almeno_versione(versione, GATEWAY_INGRESSO),
    )

# --- 13. guasti e batterie (gateway 0.8.86) -----------------------------------
# Le quindici entita' vere della TP8-88 di prova (31/12/2026): unique_id ed
# entity_id come li ha creati Home Assistant. Le tastiere a filo hanno solo il
# guasto: lo 0x09 non porta la batteria.
VERE_0886 = [
    ("tec_guasto_generale", "binary_sensor.centrale_tecnoalarm_guasto_generale"),
    ("tec_batteria_generale", "binary_sensor.centrale_tecnoalarm_batteria_bassa_generale"),
    ("tec_rete_generale", "binary_sensor.centrale_tecnoalarm_mancanza_rete_generale"),
    ("tec_disp_centrale_batteria", "binary_sensor.centrale_tecnoalarm_batteria_centrale"),
    ("tec_disp_centrale_rete", "binary_sensor.centrale_tecnoalarm_mancanza_rete_centrale"),
    ("tec_disp_sirena_bus_1_batteria", "binary_sensor.centrale_tecnoalarm_batteria_sirena_bus_1"),
    ("tec_disp_sirena_bus_1_guasto", "binary_sensor.centrale_tecnoalarm_guasto_sirena_bus_1"),
    ("tec_disp_modulo_1_guasto", "binary_sensor.centrale_tecnoalarm_guasto_modulo_di_ingresso_1"),
    ("tec_disp_modulo_2_guasto", "binary_sensor.centrale_tecnoalarm_guasto_modulo_di_ingresso_2"),
    ("tec_disp_modulo_3_guasto", "binary_sensor.centrale_tecnoalarm_guasto_modulo_di_ingresso_3"),
    ("tec_disp_tastiera_bus_1_guasto", "binary_sensor.centrale_tecnoalarm_guasto_tastiera_bus_1"),
    ("tec_disp_tastiera_bus_2_guasto", "binary_sensor.centrale_tecnoalarm_guasto_tastiera_bus_2"),
]
voci_base = [
    Voce("alarm_control_panel.p2", "tec_p_2_v30", None, "Programma 2"),
    Voce("binary_sensor.z1", "tec_z_1_v30", None, "Zona 1"),
]
# In ordine inverso: il registro non promette nessun ordine.
voci = voci_base + [Voce(eid, uid, None, uid) for uid, eid in reversed(VERE_0886)]
mappa = classifica(voci, DISPOSITIVO)
guasti = mappa["guasti"]
verifica(
    "guasti: le tre spie generali",
    guasti["generali"] == {
        "guasto": "binary_sensor.centrale_tecnoalarm_guasto_generale",
        "batteria": "binary_sensor.centrale_tecnoalarm_batteria_bassa_generale",
        "rete": "binary_sensor.centrale_tecnoalarm_mancanza_rete_generale",
    },
    guasti["generali"],
)
chiavi = [d["chiave"] for d in guasti["dispositivi"]]
verifica(
    "guasti: un dispositivo per riga, centrale e sirene prima dei moduli",
    chiavi == ["centrale", "sirena_bus_1", "modulo_1", "modulo_2", "modulo_3",
               "tastiera_bus_1", "tastiera_bus_2"],
    chiavi,
)
verifica(
    "guasti: la tastiera a filo vera, solo guasto",
    guasti["dispositivi"][5]["entita"] == {
        "guasto": "binary_sensor.centrale_tecnoalarm_guasto_tastiera_bus_1"
    }
    and guasti["dispositivi"][5]["nome"] == "Tastiera bus 1",
    guasti["dispositivi"][5],
)
sirena = guasti["dispositivi"][1]
verifica(
    "guasti: le due entita' della sirena nella stessa riga",
    sirena["entita"] == {
        "batteria": "binary_sensor.centrale_tecnoalarm_batteria_sirena_bus_1",
        "guasto": "binary_sensor.centrale_tecnoalarm_guasto_sirena_bus_1",
    },
    sirena,
)
verifica(
    "guasti: famiglia, numero e nome di riserva dalla chiave",
    (sirena["famiglia"], sirena["numero"], sirena["nome"]) == ("sirena_bus", 1, "Sirena bus 1"),
    sirena,
)
centrale = guasti["dispositivi"][0]
verifica(
    "guasti: la centrale non ha numero",
    (centrale["famiglia"], centrale["numero"], centrale["nome"]) == ("centrale", None, "Centrale"),
    centrale,
)
verifica(
    "guasti: il modulo non alimentato ha solo il guasto",
    guasti["dispositivi"][2]["entita"] == {
        "guasto": "binary_sensor.centrale_tecnoalarm_guasto_modulo_di_ingresso_1"
    }
    and guasti["dispositivi"][2]["nome"] == "Modulo di ingresso 1",
    guasti["dispositivi"][2],
)
verifica(
    "guasti: nessuna entita' dei guasti finisce fra le zone o i programmi",
    [z["entity_id"] for z in mappa["zone"]] == ["binary_sensor.z1"]
    and [p["entity_id"] for p in mappa["programmi"]] == ["alarm_control_panel.p2"],
    (mappa["zone"], mappa["programmi"]),
)

# Ordine numerico anche qui: la sirena 10 dopo la 2.
voci = [
    Voce(f"binary_sensor.b{n}", f"tec_disp_sirena_bus_{n}_batteria", None, None)
    for n in (10, 2)
] + [
    Voce("binary_sensor.r1", "tec_disp_sirena_radio_1_batteria", None, None),
    Voce("binary_sensor.t1", "tec_disp_tastiera_radio_1_batteria", None, None),
    Voce("binary_sensor.x1", "tec_disp_espansione_4_guasto", None, None),
    Voce("binary_sensor.k1", "tec_disp_tastiera_bus_1_guasto", None, None),
]
chiavi = [d["chiave"] for d in classifica(voci, DISPOSITIVO)["guasti"]["dispositivi"]]
verifica(
    "guasti: ordine numerico, radio dopo le bus, famiglia sconosciuta in fondo",
    chiavi == ["sirena_bus_2", "sirena_bus_10", "sirena_radio_1", "tastiera_bus_1",
               "tastiera_radio_1", "espansione_4"],
    chiavi,
)
tastiera = classifica(voci, DISPOSITIVO)["guasti"]["dispositivi"][3]
verifica(
    "guasti: la tastiera a filo (comando 0x09) ha il suo nome",
    tastiera["nome"] == "Tastiera bus 1" and tastiera["entita"] == {"guasto": "binary_sensor.k1"},
    tastiera,
)
estranea = classifica(voci, DISPOSITIVO)["guasti"]["dispositivi"][-1]
verifica(
    "guasti: una famiglia nuova del gateway arriva con un nome leggibile",
    estranea["nome"] == "Espansione 4" and estranea["entita"] == {"guasto": "binary_sensor.x1"},
    estranea,
)

voci = [
    Voce("binary_sensor.b1", "tec_disp_sirena_bus_1_batteria", None, None, disabilitata=True),
    Voce("binary_sensor.g1", "tec_disp_sirena_bus_1_guasto", None, None),
    Voce("binary_sensor.gg", "tec_guasto_generale", None, None, disabilitata=True),
]
guasti = classifica(voci, DISPOSITIVO)["guasti"]
verifica(
    "guasti: le disabilitate restano fuori",
    guasti["dispositivi"][0]["entita"] == {"guasto": "binary_sensor.g1"}
    and guasti["generali"]["guasto"] is None,
    guasti,
)

for estraneo in ("tec_disp_", "tec_disp_sirena", "tec_disp__batteria", "tec_disp_Sirena_1_batteria"):
    guasti = classifica([Voce("binary_sensor.x", estraneo, None, None)], DISPOSITIVO)["guasti"]
    verifica(f"guasti: {estraneo!r} non e' un dispositivo", guasti["dispositivi"] == [], guasti)

verifica(
    "guasti: gateway vecchio, chiavi presenti e vuote",
    classifica(voci_base, DISPOSITIVO)["guasti"]
    == {"generali": {"guasto": None, "batteria": None, "rete": None}, "dispositivi": []},
)
verifica(
    "guasti: anche nella mappa vuota",
    mappa_vuota()["guasti"]
    == {"generali": {"guasto": None, "batteria": None, "rete": None}, "dispositivi": []},
)
verifica(
    "guasti: due mappe non condividono la stessa sezione",
    mappa_vuota()["guasti"] is not mappa_vuota()["guasti"],
)

falliti = [e for e in esiti if not e[1]]
larghezza = max(len(n) for n, _, _ in esiti)
for nome, ok, dettaglio in esiti:
    riga = f"{'ok  ' if ok else 'FALLITO'} {nome.ljust(larghezza)}"
    if not ok:
        riga += f"   {dettaglio}"
    print(riga)
print()
if falliti:
    print(f"MAPPA: {len(falliti)} controlli falliti su {len(esiti)}")
    sys.exit(1)
print(f"MAPPA: TUTTI I CONTROLLI SUPERATI ({len(esiti)})")
sys.exit(0)
