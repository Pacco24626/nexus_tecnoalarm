/**
 * Collaudo a tavolino della scheda allarme.
 *
 * Carica la card vera dentro un DOM finto e un orologio finto, e ne prova la
 * parte che conta: la sequenza di disinserimento con codice, i rifiuti del
 * gateway, i tempi d'attesa. Nessuna dipendenza da installare.
 *
 *   node tests/test_scheda_allarme.js
 */

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

// ---------------------------------------------------------------------------
// DOM finto: solo cio' che la card usa davvero
// ---------------------------------------------------------------------------
class NodoFinto {
  constructor(tag = "#radice") {
    this.tagName = tag.toUpperCase();
    this.figli = [];
    this.attributi = {};
    this.ascoltatori = {};
    this.dataset = {};
    this._testo = "";
    this.hidden = false;
    this.disabled = false;
    const insieme = new Set();
    // className e classList sono la stessa cosa, come nel DOM vero: senza
    // questo una classe messa alla creazione non si vedrebbe da classList.
    Object.defineProperty(this, "className", {
      get: () => Array.from(insieme).join(" "),
      set: (valore) => {
        insieme.clear();
        String(valore).split(/\s+/).filter(Boolean).forEach((nome) => insieme.add(nome));
      },
    });
    this.classList = {
      add: (...nomi) => nomi.forEach((n) => insieme.add(n)),
      remove: (...nomi) => nomi.forEach((n) => insieme.delete(n)),
      toggle(nome, forza) {
        const accesa = forza === undefined ? !insieme.has(nome) : Boolean(forza);
        if (accesa) insieme.add(nome); else insieme.delete(nome);
        return accesa;
      },
      contains: (nome) => insieme.has(nome),
    };
  }
  setAttribute(chiave, valore) {
    if (chiave === "hidden") this.hidden = true;
    this.attributi[chiave] = String(valore);
  }
  getAttribute(chiave) { return chiave in this.attributi ? this.attributi[chiave] : null; }
  removeAttribute(chiave) {
    if (chiave === "hidden") this.hidden = false;
    delete this.attributi[chiave];
  }
  toggleAttribute(chiave, forza) {
    if (forza) this.setAttribute(chiave, ""); else this.removeAttribute(chiave);
    return Boolean(forza);
  }
  hasAttribute(chiave) { return chiave in this.attributi; }
  appendChild(figlio) { this.figli.push(figlio); return figlio; }
  replaceChildren(...figli) { this.figli = []; this._testo = ""; figli.forEach((f) => this.appendChild(f)); }
  addEventListener(tipo, funzione) { (this.ascoltatori[tipo] = this.ascoltatori[tipo] || []).push(funzione); }
  click() { (this.ascoltatori.click || []).forEach((f) => f({})); }
  set textContent(valore) { this._testo = String(valore); this.figli = []; }
  get textContent() { return this._testo + this.figli.map((f) => f.textContent).join(""); }
  set innerHTML(_valore) { this.figli = []; this._testo = ""; }
  querySelectorAll(selettore) {
    const trovati = [];
    const visita = (nodo) => nodo.figli.forEach((f) => {
      if (selettore === "button" && f.tagName === "BUTTON") trovati.push(f);
      visita(f);
    });
    visita(this);
    return trovati;
  }
  tutti() {
    const elenco = [];
    const visita = (nodo) => { elenco.push(nodo); nodo.figli.forEach(visita); };
    visita(this);
    return elenco;
  }
}

// ---------------------------------------------------------------------------
// Orologio finto: i 15 secondi d'attesa passano in un istante
// ---------------------------------------------------------------------------
let adesso = 0;
let prossimoId = 0;
const timer = [];

function impostaTimer(funzione, ms) {
  const voce = { id: ++prossimoId, quando: adesso + (ms || 0), funzione };
  timer.push(voce);
  return voce.id;
}
function cancellaTimer(id) {
  const indice = timer.findIndex((t) => t.id === id);
  if (indice >= 0) timer.splice(indice, 1);
}
async function svuota() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
async function avanza(ms) {
  const fine = adesso + ms;
  for (let giri = 0; giri < 1000; giri++) {
    timer.sort((a, b) => a.quando - b.quando);
    const primo = timer[0];
    if (!primo || primo.quando > fine) break;
    timer.shift();
    adesso = primo.quando;
    primo.funzione();
    await svuota();
  }
  adesso = fine;
  await svuota();
}

// ---------------------------------------------------------------------------
// Caricamento della card vera
// ---------------------------------------------------------------------------
const registrati = {};
const contesto = {
  console: { info() {}, error: console.error, warn: console.warn, log: console.log },
  setTimeout: impostaTimer,
  clearTimeout: cancellaTimer,
  document: { createElement: (tag) => new NodoFinto(tag) },
  HTMLElement: class {
    attachShadow() { return new NodoFinto("#shadow"); }
    appendChild() {}
    dispatchEvent() {}
  },
  customElements: {
    get: (nome) => registrati[nome],
    define: (nome, classe) => { registrati[nome] = classe; },
  },
  CustomEvent: class { constructor(tipo, init) { this.type = tipo; this.detail = init && init.detail; } },
  // L'identita' del dispositivo vive qui. Una Map basta: serve ricordare fra
  // una chiamata e l'altra, non fra un processo e l'altro.
  localStorage: (() => {
    const dentro = new Map();
    return {
      getItem: (k) => (dentro.has(k) ? dentro.get(k) : null),
      setItem: (k, v) => { dentro.set(k, String(v)); },
      removeItem: (k) => { dentro.delete(k); },
      _svuota: () => dentro.clear(),
    };
  })(),
  // Numeri finti ma stabili: l'identificativo di prova dev'essere prevedibile.
  crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = i + 1; return a; } },
};
contesto.document.querySelector = () => null;
// Il guardiano del preallarme vive fuori dalla scheda e vuole il frontend di
// Home Assistant: qui si prova la card, e lo si tiene spento segnandolo come
// gia' avviato. La sua logica si prova dove si puo', cioe' nei pezzi puri.
contesto.__nexusTecnoalarmGuardiano = true;
contesto.window = contesto;
vm.createContext(contesto);

const SORGENTE = path.join(
  __dirname, "..", "custom_components", "nexus_tecnoalarm", "www", "nexus-tecnoalarm-allarme.js"
);
vm.runInContext(fs.readFileSync(SORGENTE, "utf8"), contesto, { filename: SORGENTE });

const Scheda = registrati["nexus-tecnoalarm-allarme"];
if (!Scheda) {
  console.error("La card non si e' registrata");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Home Assistant finto
// ---------------------------------------------------------------------------
const MAPPA = "sensor.tecnoalarm_mappa_allarme";
const TOTALE = { numero: 1, entity_id: "alarm_control_panel.totale", nome: "Totale" };
const NOTTE = { numero: 2, entity_id: "alarm_control_panel.notte", nome: "Notte" };

let orologioStati = 0;
function stato(entity_id, valore, attributi = {}) {
  return { entity_id, state: valore, attributes: attributi, last_updated: `t${++orologioStati}` };
}

// Il gateway pubblica l'azzeramento memorie dalla V0.8.55: con i gateway
// vecchi le due chiavi non ci sono proprio.
let memorieNellaMappa = false;

// Le spie «zone aperte» arrivano dalla V0.8.55: {numero: {stato, zone, totale}}.
let spieNellaMappa = {};

// L'interruttore di scavalco, anche lui dalla V0.8.55.
let scavalcoNellaMappa = false;

// Impianto senza aree assegnate: il caso di ogni installazione nuova.
let zoneSenzaArea = false;

// Il tastierino automatico: {tastierino_preallarme, dispositivi_preallarme}.
let tastierinoNellaMappa = {};

// L'interruttore della tastiera remota, se l'integrazione lo pubblica: null
// e' un'integrazione precedente alla 2.9.0, dove la riga non deve comparire.
let interruttoreNellaMappa = null;

// La capacita' del gateway davanti a noi, pubblicata dall'integrazione. Falsa
// vuol dire gateway precedente alla V0.8.59: li' 'pending' e' il tempo d'USCITA
// e nessun programma va mai in 'triggered'.
let ingressoDistinto = true;

// Guasti e batterie (gateway 0.8.86): la sezione `guasti` della mappa, o null
// per un'integrazione/un gateway che non la pubblica.
let guastiNellaMappa = null;

function statoMappa(rifiuti = {}) {
  return stato(MAPPA, "5", {
    ruolo: "mappa_allarme",
    ...(memorieNellaMappa
      ? { azzera_memorie: "button.azzera_memorie", memorie: "binary_sensor.memorie" }
      : {}),
    dispositivo_trovato: true,
    programmi: [TOTALE, NOTTE].map((p) => ({
      ...p,
      zone_aperte: spieNellaMappa[p.numero] ? `binary_sensor.zoneap_${p.numero}` : null,
    })),
    zone: [
      // La 1 ha casa, la 2 no: cosi' si prova anche il gruppo di coda.
      { numero: 1, entity_id: "binary_sensor.porta", nome: "Porta",
        area: zoneSenzaArea ? null : "Salotto", piano: zoneSenzaArea ? null : "Piano Terra" },
      { numero: 2, entity_id: "binary_sensor.finestra", nome: "Finestra",
        area: null, piano: null },
    ],
    telecomandi: [{ numero: 1, entity_id: "switch.luce", nome: "Luce" }],
    allarme_generale: "binary_sensor.allarme",
    ...(scavalcoNellaMappa ? { consenti_zone_aperte: "switch.consenti" } : {}),
    ...tastierinoNellaMappa,
    ...(interruttoreNellaMappa ? { interruttore_tastiera: interruttoreNellaMappa } : {}),
    ingresso_distinto: ingressoDistinto,
    ...(guastiNellaMappa ? { guasti: guastiNellaMappa } : {}),
    rifiuti,
  });
}

/** Una prova: una scheda nuova, uno stato iniziale, un gateway finto. */
function prepara({ totale = "armed_away", notte = "disarmed", rifiuti = {}, porta = "off", allarme = "off", gateway, registro, memorie, spie, scavalco, esclusaPorta = false, config, zoneSenzaArea: senzaArea = false, tastierino, tastiera,
  gatewayVecchio = false, amministratore = true, guasti }) {
  timer.length = 0;
  guastiNellaMappa = guasti ? guasti.mappa : null;
  memorieNellaMappa = memorie !== undefined;
  spieNellaMappa = spie || {};
  scavalcoNellaMappa = Boolean(scavalco);
  zoneSenzaArea = Boolean(senzaArea);
  tastierinoNellaMappa = tastierino || {};
  interruttoreNellaMappa = tastiera ? "switch.tecnoalarm_tastiera_remota" : null;
  ingressoDistinto = !gatewayVecchio;
  contesto.localStorage._svuota();
  const chiamate = [];
  const scheda = new Scheda();
  const casa = {
    stati: {
      [MAPPA]: statoMappa(rifiuti),
      [TOTALE.entity_id]: stato(TOTALE.entity_id, totale),
      [NOTTE.entity_id]: stato(NOTTE.entity_id, notte),
      "binary_sensor.porta": stato("binary_sensor.porta", porta, {
        // Come le pubblica il gateway: stringhe, non booleani. Il banco lo
        // diceva sbagliato e copriva un difetto (10/10/2026).
        device_class: "door", ...(esclusaPorta ? { esclusa: "ON", allarme: "OFF" } : {}),
      }),
      "binary_sensor.finestra": stato("binary_sensor.finestra", "off", { device_class: "window" }),
      "switch.luce": stato("switch.luce", "off"),
      "binary_sensor.allarme": stato("binary_sensor.allarme", allarme),
    },
  };

  if (memorie !== undefined) {
    casa.stati["binary_sensor.memorie"] = stato("binary_sensor.memorie", memorie, { device_class: "problem" });
    casa.stati["button.azzera_memorie"] = stato("button.azzera_memorie", "unknown");
  }

  if (scavalcoNellaMappa) casa.stati["switch.consenti"] = stato("switch.consenti", "off");

  for (const [id, [valore, attributi]] of Object.entries((guasti && guasti.stati) || {})) {
    casa.stati[id] = stato(id, valore, attributi || {});
  }

  if (interruttoreNellaMappa) {
    casa.stati[interruttoreNellaMappa] = stato(interruttoreNellaMappa, tastiera);
  }

  for (const [numero, spia] of Object.entries(spieNellaMappa)) {
    const id = `binary_sensor.zoneap_${numero}`;
    const nomi = spia.zone || [];
    casa.stati[id] = stato(id, spia.stato, {
      ruolo: "zone_aperte_programma",
      programma: Number(numero),
      device_class: "problem",
      zone_aperte: nomi,
      totale: spia.totale === undefined ? nomi.length : spia.totale,
    });
  }

  // Il registro eventi: entita' con un identificativo qualunque, perche' la
  // scheda deve trovarla dall'attributo 'ruolo' e non dal nome. Accanto, due
  // esche: un'altra entita' con un attributo 'eventi' (come il cancello Nice,
  // che su un impianto vero c'e' davvero) e la mappa stessa.
  if (registro) {
    casa.stati["sensor.un_nome_qualunque"] = stato(
      "sensor.un_nome_qualunque",
      registro.stato === undefined ? (registro.eventi || [])[0] || "" : registro.stato,
      {
        ruolo: "registro_eventi",
        eventi: registro.eventi || [],
        totale: registro.totale,
        aggiornato: registro.aggiornato,
      }
    );
    casa.stati["sensor.cancello_registro"] = stato("sensor.cancello_registro", "x", {
      ruolo: "mappa_cancello",
      eventi: ["non sono io"],
    });
  }

  const pubblica = () => {
    scheda.hass = {
      states: { ...casa.stati },
      formatEntityState: (s) => s.state,
      // Chi guarda la plancia: dalla 2.10.0 abilitare un dispositivo e'
      // riservato agli amministratori, e la scheda lo chiede a hass.user.
      user: { name: "Prova", is_admin: amministratore },
      callService: async (dominio, servizio, dati, bersaglio) => {
        // Il bersaglio conta: i pulsanti ricevono l'entita' li', non nei dati.
        chiamate.push({ dominio, servizio, dati, bersaglio });
        if (gateway) return gateway({ dominio, servizio, dati, casa, cambia, rifiuta });
        return undefined;
      },
    };
  };
  // Il gateway risponde dopo un secondo, come farebbe la centrale.
  const cambia = (entita, valore) => impostaTimer(() => {
    casa.stati[entita] = stato(entita, valore, casa.stati[entita].attributes);
    pubblica();
  }, 1000);
  const rifiuta = (numero, esito, ts, extra = {}) => impostaTimer(() => {
    const vecchi = casa.stati[MAPPA].attributes.rifiuti || {};
    casa.stati[MAPPA] = statoMappa({
      ...vecchi,
      [String(numero)]: { esito, programma: numero, ts, ...extra },
    });
    pubblica();
  }, 1000);

  scheda.setConfig({ entity: MAPPA, ...(config || {}) });
  pubblica();
  return { scheda, chiamate, casa, pubblica };
}

/** Digita il codice come l'utente: se il dialogo non c'e', lo apre dalla riga. */
function digita(scheda, codice, programma = TOTALE) {
  if (scheda._el.dialogo.velo.hidden) apriDisinserimento(scheda, programma);
  for (const cifra of codice) scheda._premi(cifra);
}
/** Il pulsante della riga: con il programma inserito apre il dialogo del codice. */
function apriDisinserimento(scheda, programma = TOTALE) {
  scheda._el.programmi.get(programma.entity_id).bottone.click();
}
function azioneDialogo(scheda, etichetta) {
  return scheda._el.dialogo.azioni.figli.find((b) => b.textContent === etichetta);
}
function tastiDisinserimento(scheda) {
  return scheda._el.disinserimenti ? scheda._el.disinserimenti.figli.map((b) => b.textContent) : [];
}
/** La riga del programma: elemento della spia, testo, tono, bottone. */
function rigaProgramma(scheda, programma) {
  const voce = scheda._el.programmi.get(programma.entity_id);
  return {
    spia: voce.zoneAperte,
    testo: voce.zoneAperte.hidden ? "" : voce.zoneAperte.textContent,
    tono: voce.zoneAperte.dataset.tono,
    bottone: voce.bottone,
  };
}
function messaggio(scheda) { return scheda._messaggio ? scheda._messaggio.testo : ""; }
function bottoni(scheda) {
  return scheda._radice.tutti().filter((n) => n.tagName === "BUTTON");
}
function bottone(scheda, testo) { return bottoni(scheda).find((b) => b.textContent === testo); }

async function disinserisci(scheda, programmi, attesa = 1500) {
  const promessa = scheda._disinserisci(programmi);
  await svuota();
  await avanza(attesa);
  await promessa;
}

// ---------------------------------------------------------------------------
// Prove
// ---------------------------------------------------------------------------
const esiti = [];
function verifica(nome, condizione, dettaglio = "") { esiti.push({ nome, ok: Boolean(condizione), dettaglio }); }

async function prove() {
  // 1. il gateway accetta
  {
    const { scheda, chiamate } = prepara({
      gateway: ({ dati, cambia }) => { cambia(dati.entity_id, "disarmed"); },
    });
    digita(scheda, "1234");
    await disinserisci(scheda, [TOTALE]);
    verifica("disinserimento accettato: un comando con il codice",
      chiamate.length === 1 && chiamate[0].servizio === "alarm_disarm" && chiamate[0].dati.code === "1234",
      JSON.stringify(chiamate));
    verifica("disinserimento accettato: messaggio di conferma", messaggio(scheda) === "Disinserito", messaggio(scheda));
    verifica("dopo il tentativo il codice e' cancellato", scheda._codice === "", scheda._codice);
    verifica("dopo il tentativo la scheda non e' piu' occupata", scheda._occupato === false);
  }

  // 2. codice sbagliato, rifiutato dal gateway
  {
    const { scheda } = prepara({
      gateway: ({ rifiuta }) => { rifiuta(1, "codice_errato", 500); },
    });
    digita(scheda, "9999");
    await disinserisci(scheda, [TOTALE]);
    verifica("rifiuto del gateway: «Codice errato»", messaggio(scheda) === "Codice errato", messaggio(scheda));
  }

  // 2b. la centrale non ha risposto: il gateway lo dice, e non e' «non eseguito»
  {
    // Dalla V0.8.60 il gateway dichiara perso lo scambio dopo 4 secondi. Non
    // sappiamo se il comando sia arrivato: la frase deve dirlo, e il tono e'
    // quello dell'attenzione, non quello dell'allarme.
    const { scheda } = prepara({
      gateway: ({ rifiuta }) => { rifiuta(1, "nessuna_risposta", 500); },
    });
    digita(scheda, "1234");
    await disinserisci(scheda, [TOTALE]);
    verifica("il gateway non ha avuto risposta: «Nessuna conferma dalla centrale»",
      messaggio(scheda) === "Nessuna conferma dalla centrale", messaggio(scheda));
    verifica("e il tono e' attenzione, non allarme",
      scheda._el.messaggio.dataset.tono === "attenzione",
      scheda._el.messaggio.dataset.tono);
  }

  // 3. un rifiuto VECCHIO non va scambiato per l'esito di questo tentativo
  {
    const { scheda } = prepara({
      rifiuti: { 1: { esito: "codice_errato", programma: 1, ts: 100 } },
      gateway: () => {},  // il gateway non risponde affatto
    });
    digita(scheda, "1234");
    await disinserisci(scheda, [TOTALE], 16000);
    verifica("rifiuto vecchio ignorato: si arriva al tempo scaduto",
      messaggio(scheda) === "Nessuna conferma dalla centrale", messaggio(scheda));
  }

  // 4. «Tutto»: il primo passa, il secondo viene rifiutato
  {
    const { scheda, chiamate } = prepara({
      notte: "armed_away",
      gateway: ({ dati, cambia, rifiuta }) => {
        if (dati.entity_id === TOTALE.entity_id) cambia(TOTALE.entity_id, "disarmed");
        else rifiuta(2, "codice_errato", 900);
      },
    });
    digita(scheda, "1234");
    const promessa = scheda._disinserisci(scheda._disinseribiliOra());
    await svuota();
    await avanza(1500);
    await avanza(1500);
    await promessa;
    verifica("tutto: due comandi, nell'ordine della centrale",
      chiamate.map((c) => c.dati.entity_id).join(",") === `${TOTALE.entity_id},${NOTTE.entity_id}`,
      chiamate.map((c) => c.dati.entity_id).join(","));
    verifica("tutto: il messaggio dice quanti sono passati",
      messaggio(scheda) === "Disinseriti 1 su 2, poi: Codice errato", messaggio(scheda));
  }

  // 5. «Tutto» si ferma al primo rifiuto
  {
    const { scheda, chiamate } = prepara({
      notte: "armed_away",
      gateway: ({ rifiuta }) => { rifiuta(1, "codice_errato", 700); },
    });
    digita(scheda, "0000");
    await disinserisci(scheda, scheda._disinseribiliOra());
    verifica("tutto: dopo un codice errato non si prova il programma successivo",
      chiamate.length === 1, `${chiamate.length} comandi`);
  }

  // 6. gateway precedente alla V0.8.31: il codice lo verifica ancora Home Assistant
  {
    const { scheda, chiamate } = prepara({
      gateway: () => { throw { message: "Invalid alarm code provided" }; },
    });
    digita(scheda, "1111");
    await disinserisci(scheda, [TOTALE]);
    verifica("errore di Home Assistant sul codice: «Codice errato»",
      messaggio(scheda) === "Codice errato" && chiamate.length === 1, messaggio(scheda));
  }

  // 7. un esito sconosciuto non deve mai dire «codice errato»
  {
    const { scheda } = prepara({
      gateway: ({ rifiuta }) => { rifiuta(1, "centrale_non_risponde", 800); },
    });
    digita(scheda, "1234");
    await disinserisci(scheda, [TOTALE]);
    verifica("esito sconosciuto: messaggio generico, non «codice errato»",
      messaggio(scheda) === "Il gateway non ha eseguito il comando (centrale_non_risponde)",
      messaggio(scheda));
  }

  // 8. il codice non si vede mai
  {
    const { scheda } = prepara({});
    digita(scheda, "1234");
    const mostrato = scheda._el.codice.textContent;
    verifica("il codice appare come pallini, mai come cifre",
      mostrato === "●●●●" && !/\d/.test(mostrato), mostrato);
  }

  // 9. il codice dimenticato si cancella da solo
  {
    const { scheda } = prepara({});
    digita(scheda, "12");
    await avanza(31000);
    verifica("codice cancellato dopo 30 secondi", scheda._codice === "", scheda._codice);
  }

  // 10. inserimento a un tocco, senza codice
  {
    const { scheda, chiamate } = prepara({ totale: "disarmed" });
    const inserisci = bottoni(scheda).find((b) => b.getAttribute("aria-label") === "Inserisci Totale");
    inserisci.click();
    await svuota();
    verifica("inserimento: arm_away senza codice",
      chiamate.length === 1 && chiamate[0].servizio === "alarm_arm_away" && !("code" in chiamate[0].dati),
      JSON.stringify(chiamate));
  }

  // 11. il dialogo del disinserimento
  {
    // Un programma solo inserito: niente «tutto», sarebbe lo stesso pulsante
    // scritto due volte.
    const { scheda } = prepara({ totale: "armed_away", notte: "disarmed" });
    verifica("a riposo il dialogo e' chiuso", scheda._el.dialogo.velo.hidden === true);
    apriDisinserimento(scheda);
    verifica("il pulsante della riga apre il dialogo",
      scheda._el.dialogo.velo.hidden === false && Boolean(scheda._el.codice));
    verifica("un solo programma inserito: nessun «tutto»",
      tastiDisinserimento(scheda).join("|") === "Disinserisci Totale",
      tastiDisinserimento(scheda).join("|"));
    verifica("pulsanti spenti finche' manca il codice",
      scheda._el.disinserimenti.figli.every((b) => b.disabled === true));
  }
  {
    // Due inseriti: prima quello da cui sei entrato, poi «tutto», poi l'altro.
    const { scheda } = prepara({ totale: "armed_away", notte: "armed_away" });
    apriDisinserimento(scheda, NOTTE);
    verifica("si entra da Notte: Notte per primo, poi tutto, poi Totale",
      tastiDisinserimento(scheda).join("|")
        === "Disinserisci Notte|Disinserisci tutto|Disinserisci Totale",
      tastiDisinserimento(scheda).join("|"));
  }
  {
    // Annulla: via il dialogo e via il codice gia' digitato.
    const { scheda, chiamate } = prepara({ totale: "armed_away" });
    digita(scheda, "1234");
    azioneDialogo(scheda, "Annulla").click();
    verifica("Annulla: dialogo chiuso, codice dimenticato, nessun comando",
      scheda._el.dialogo.velo.hidden === true && scheda._codice === "" && chiamate.length === 0,
      `${scheda._codice}/${chiamate.length}`);
  }
  {
    // A tutto schermo solo il dialogo con il tastierino: una domanda da due
    // righe presa a tutta pagina sarebbe sproporzionata.
    const { scheda } = prepara({ totale: "armed_away", memorie: "on" });
    apriDisinserimento(scheda);
    verifica("il dialogo del codice chiede lo schermo intero",
      scheda._el.dialogo.riquadro.classList.contains("pieno"));
    azioneDialogo(scheda, "Annulla").click();
    scheda._el.memorie.bottone.click();
    verifica("la conferma delle memorie resta una finestrella",
      scheda._el.dialogo.riquadro.classList.contains("pieno") === false);
  }
  {
    // Il tastierino non sta piu' nel corpo della scheda.
    const { scheda } = prepara({ totale: "armed_away" });
    verifica("niente tastierino fisso sotto i programmi",
      scheda._radice.tutti().filter((n) => n.className === "tasto").length === 0);
  }
  {
    // Riuscito: il dialogo si toglie di mezzo da solo.
    const { scheda } = prepara({
      totale: "armed_away",
      gateway: ({ cambia }) => cambia(TOTALE.entity_id, "disarmed"),
    });
    digita(scheda, "1234");
    scheda._el.disinserimenti.figli[0].click();
    await svuota();
    await avanza(1500);
    verifica("disinserito: il dialogo si chiude e il messaggio resta sotto",
      scheda._el.dialogo.velo.hidden === true && messaggio(scheda) === "Disinserito",
      messaggio(scheda));
  }
  {
    // Codice errato: il dialogo resta aperto, cosi' si ridigita senza
    // ricominciare dalla riga del programma.
    const { scheda } = prepara({
      totale: "armed_away",
      gateway: ({ rifiuta }) => rifiuta(1, "codice_errato", 950),
    });
    digita(scheda, "9999");
    scheda._el.disinserimenti.figli[0].click();
    await svuota();
    await avanza(1500);
    verifica("codice errato: dialogo aperto e codice azzerato",
      scheda._el.dialogo.velo.hidden === false && scheda._codice === ""
      && messaggio(scheda) === "Codice errato", messaggio(scheda));
  }

  // 12. filtro delle zone: si parte da quelle da verificare
  {
    const { scheda } = prepara({ porta: "on" });
    const porta = scheda._el.zone.get("binary_sensor.porta").tessera;
    const finestra = scheda._el.zone.get("binary_sensor.finestra").tessera;
    verifica("all'apertura si vedono solo le zone da verificare",
      scheda._filtroZone === "verificare" && porta.hidden === false && finestra.hidden === true,
      scheda._filtroZone);
    verifica("il tasto «Da verificare» risulta quello premuto",
      bottoni(scheda).find((b) => b.textContent === "Da verificare")
        .getAttribute("aria-pressed") === "true");
    bottoni(scheda).find((b) => b.textContent === "Tutte").click();
    verifica("premuto «Tutte» tornano tutte",
      scheda._filtroZone === "tutte" && porta.hidden === false && finestra.hidden === false);
  }
  {
    // Niente da verificare: l'elenco e' vuoto e lo dice, invece di un buco.
    const { scheda } = prepara({ porta: "off" });
    verifica("niente da verificare: lo si scrive",
      scheda._el.vuotoZone.hidden === false
      && scheda._el.vuotoZone.textContent === "Nessuna zona da verificare.",
      scheda._el.vuotoZone.textContent);
    verifica("niente da verificare: il conteggio non parla di segnalazioni",
      scheda._el.conteggioZone.textContent === "tutte chiuse · 2",
      scheda._el.conteggioZone.textContent);
  }
  {
    // Una zona ESCLUSA e chiusa: non impedisce l'inserimento, ma e' proprio
    // quella che vuoi vedere prima di inserire. Prima spariva.
    const { scheda } = prepara({ porta: "off", esclusaPorta: true });
    verifica("la bandierina arriva come stringa e si accende lo stesso",
      contesto.bandierineDi({ esclusa: "ON" }).length === 1
      && contesto.bandierineDi({ esclusa: "OFF" }).length === 0
      && contesto.bandierineDi({ esclusa: true }).length === 1
      && contesto.bandierineDi({ esclusa: "off" }).length === 0
      && contesto.bandierineDi({ esclusa: "qualunque cosa" }).length === 0,
      JSON.stringify(["ON", "OFF", true, "off", "qualunque cosa"].map(
        (v) => contesto.bandierineDi({ esclusa: v }).length)));
    const porta = scheda._el.zone.get("binary_sensor.porta").tessera;
    verifica("zona esclusa e chiusa: resta in vista", porta.hidden === false);
    verifica("il conteggio dice che c'e' una segnalazione",
      scheda._el.conteggioZone.textContent === "tutte chiuse · 2 · 1 segnalata",
      scheda._el.conteggioZone.textContent);
  }
  {
    // Una zona che non risponde: non sappiamo com'e', e non saperlo e' gia'
    // un motivo per guardarla.
    const { scheda } = prepara({ porta: "unavailable" });
    verifica("zona che non risponde: resta in vista",
      scheda._el.zone.get("binary_sensor.porta").tessera.hidden === false);
  }

  // 12-bis. raggruppamento delle zone
  const titoliGruppi = (scheda) => scheda._el.gruppiZone
    .filter((g) => !g.blocco.hidden)
    .map((g) => (g.titolo && !g.titolo.hidden ? g.titolo.textContent : "(senza titolo)"));
  {
    // Predefinito: per piano, e chi non ce l'ha va in fondo.
    const { scheda } = prepara({ porta: "on" });
    bottoni(scheda).find((b) => b.textContent === "Tutte").click();
    verifica("predefinito: si raggruppa per piano",
      scheda._raggruppa === "piano"
      && titoliGruppi(scheda).join("|") === "Piano Terra|Senza piano",
      titoliGruppi(scheda).join("|"));
  }
  {
    // Impianto appena installato: nessuna zona assegnata a un'area. Un titolo
    // «Senza piano» sopra l'elenco intero non dividerebbe niente e sembrerebbe
    // un difetto - ed e' quello che vedono tutti al primo avvio.
    const { scheda } = prepara({ porta: "on", zoneSenzaArea: true });
    bottoni(scheda).find((b) => b.textContent === "Tutte").click();
    verifica("nessuna area assegnata: nessuna intestazione",
      titoliGruppi(scheda).join("|") === "(senza titolo)",
      titoliGruppi(scheda).join("|"));
    verifica("nessuna area assegnata: le zone ci sono tutte",
      [...scheda._el.zone.values()].filter((v) => !v.tessera.hidden).length === 2,
      String([...scheda._el.zone.values()].filter((v) => !v.tessera.hidden).length));
  }
  {
    const { scheda } = prepara({ porta: "on", config: { raggruppa: "area" } });
    bottoni(scheda).find((b) => b.textContent === "Tutte").click();
    verifica("per area: i titoli sono le stanze",
      titoliGruppi(scheda).join("|") === "Salotto|Senza area",
      titoliGruppi(scheda).join("|"));
  }
  {
    const { scheda } = prepara({ porta: "on", config: { raggruppa: "nessuno" } });
    bottoni(scheda).find((b) => b.textContent === "Tutte").click();
    verifica("nessun raggruppamento: un gruppo solo e senza titolo",
      titoliGruppi(scheda).join("|") === "(senza titolo)",
      titoliGruppi(scheda).join("|"));
  }
  {
    // Un valore scritto a mano che non esiste non deve rompere la scheda.
    const { scheda } = prepara({ porta: "on", config: { raggruppa: "per stanza" } });
    verifica("valore sconosciuto: si ripiega sul predefinito",
      scheda._raggruppa === "piano", scheda._raggruppa);
  }
  {
    // In «Da verificare» i titoli spariscono e i gruppi vuoti con loro:
    // un'intestazione sopra una tessera sola e' rumore.
    const { scheda } = prepara({ porta: "on" });
    verifica("da verificare: nessun titolo e solo il gruppo che ha qualcosa",
      titoliGruppi(scheda).join("|") === "(senza titolo)",
      titoliGruppi(scheda).join("|"));
    verifica("da verificare: il gruppo senza tessere visibili sparisce",
      scheda._el.gruppiZone.filter((g) => !g.blocco.hidden).length === 1,
      String(scheda._el.gruppiZone.filter((g) => !g.blocco.hidden).length));
  }

  // 12-ter. gli stati del programma della V0.8.59
  {
    // 'pending' e' l'INGRESSO, non l'uscita. Fino alla 0.8.58 ci finiva anche
    // il tempo d'uscita; da ora scrivere «In inserimento…» qui sarebbe
    // l'opposto della verita' mentre qualcuno sta entrando in casa.
    const { scheda } = prepara({ totale: "pending" });
    const voce = scheda._el.programmi.get(TOTALE.entity_id);
    verifica("pending: «Ingresso in corso», non «In inserimento…»",
      voce.stato.textContent === "Ingresso in corso" && voce.riga.dataset.stato === "ingresso",
      voce.stato.textContent);
    verifica("durante l'ingresso si puo' ancora disinserire: e' il momento in cui serve",
      voce.bottone.hidden === false && voce.bottone.textContent === "Disinserisci");
  }
  {
    // L'uscita resta l'uscita.
    const { scheda } = prepara({ totale: "arming" });
    const voce = scheda._el.programmi.get(TOTALE.entity_id);
    verifica("arming: resta «In inserimento…»",
      voce.stato.textContent === "In inserimento…" && voce.riga.dataset.stato === "transizione",
      voce.stato.textContent);
  }
  {
    // Parzializzato: inserito a meta', e va detto. Chiamarlo «Inserito» come
    // il totale nasconde proprio la differenza che conta.
    const { scheda } = prepara({ totale: "armed_home" });
    const voce = scheda._el.programmi.get(TOTALE.entity_id);
    verifica("armed_home: «Parzializzato», e si disinserisce",
      voce.stato.textContent === "Parzializzato"
      && voce.riga.dataset.stato === "parzializzato"
      && voce.bottone.textContent === "Disinserisci",
      voce.stato.textContent);
  }
  {
    // Allarme scattato su questo programma: dalla V0.8.59 arriva 'triggered'
    // sul pannello, non solo sul sensore generale.
    const { scheda } = prepara({ totale: "triggered" });
    const voce = scheda._el.programmi.get(TOTALE.entity_id);
    verifica("triggered: «In allarme», e si disinserisce",
      voce.stato.textContent === "In allarme" && voce.riga.dataset.stato === "allarme"
      && voce.bottone.textContent === "Disinserisci",
      voce.stato.textContent);
  }
  {
    // Il dialogo del codice si apre anche da un programma in ingresso.
    const { scheda } = prepara({ totale: "pending", notte: "disarmed" });
    apriDisinserimento(scheda);
    verifica("ingresso: il tastierino si apre lo stesso",
      scheda._el.dialogo.velo.hidden === false
      && tastiDisinserimento(scheda).join("|") === "Disinserisci Totale",
      tastiDisinserimento(scheda).join("|"));
  }

  // 13. allarme in corso e memoria rimasta
  {
    // La sirena che suona adesso: il programma e' 'triggered'.
    const { scheda } = prepara({ allarme: "on", totale: "triggered" });
    verifica("allarme in corso: fascia rossa, parole da allarme",
      scheda._el.banner.hidden === false
      && scheda._el.banner.hasAttribute("data-memoria") === false
      && scheda._el.bannerTesto.textContent === "Allarme in corso",
      scheda._el.bannerTesto.textContent);
  }
  {
    // Finito l'allarme il programma torna a riposo, ma il sensore di allarme
    // generale resta acceso finche' non si azzerano le memorie. Era il difetto
    // del 10/10/2026: la fascia continuava a dire «in corso» a impianto fermo.
    const { scheda } = prepara({ allarme: "on", totale: "disarmed" });
    verifica("allarme finito, memoria rimasta: la fascia cambia parole",
      scheda._el.banner.hidden === false
      && scheda._el.banner.hasAttribute("data-memoria") === true
      && scheda._el.bannerTesto.textContent === "Allarme in memoria",
      scheda._el.bannerTesto.textContent);
  }
  {
    const { scheda } = prepara({ allarme: "off" });
    verifica("ne' allarme ne' memoria: fascia nascosta", scheda._el.banner.hidden === true);
  }
  {
    // Il secondo allarme del 10/10/2026: il sensore di allarme generale non si
    // e' acceso per niente, solo la spia delle memorie. Con una sorgente sola
    // la fascia non sarebbe mai comparsa.
    const { scheda } = prepara({ allarme: "off", memorie: "on", totale: "disarmed" });
    verifica("allarme generale muto ma memorie accese: la fascia c'e' lo stesso",
      scheda._el.banner.hidden === false
      && scheda._el.banner.hasAttribute("data-memoria") === true
      // Le memorie coprono anche rete e batteria: da sole non dicono «allarme».
      && scheda._el.bannerTesto.textContent === "Memoria da azzerare",
      scheda._el.bannerTesto.textContent);
  }
  {
    const { scheda } = prepara({ allarme: "off", memorie: "off" });
    verifica("memorie azzerate: la fascia sparisce", scheda._el.banner.hidden === true);
  }
  {
    // Subito dopo un allarme sono accesi tutti e due, e il generale si spegne
    // qualche secondo dopo. Senza precedenza alle memorie la fascia direbbe
    // «Allarme in memoria» per quei secondi e poi cambierebbe di nuovo.
    const { scheda } = prepara({ allarme: "on", memorie: "on", totale: "disarmed" });
    verifica("generale e memorie insieme: comandano le memorie, niente sfarfallio",
      scheda._el.bannerTesto.textContent === "Memoria da azzerare",
      scheda._el.bannerTesto.textContent);
  }
  {
    // La sirena prima che la memoria si accenda: comanda il programma.
    const { scheda } = prepara({ allarme: "off", totale: "triggered" });
    verifica("programma in allarme senza memoria: resta un allarme in corso",
      scheda._el.banner.hidden === false
      && scheda._el.banner.hasAttribute("data-memoria") === false
      && scheda._el.bannerTesto.textContent === "Allarme in corso");
  }

  // 13b. gateway vecchio: la scheda non deve raccontare bugie
  {
    // Fino alla V0.8.58 'pending' e' il tempo d'USCITA. Dirgli «Ingresso in
    // corso» sarebbe l'opposto della verita' proprio mentre esci di casa.
    const { scheda } = prepara({ totale: "pending", gatewayVecchio: true });
    verifica("gateway vecchio: 'pending' e' l'uscita, non l'ingresso",
      scheda._el.programmi.get(TOTALE.entity_id).stato.textContent === "In inserimento…",
      scheda._el.programmi.get(TOTALE.entity_id).stato.textContent);
  }
  {
    const { scheda } = prepara({ totale: "pending" });
    verifica("CONTROPROVA gateway nuovo: 'pending' e' l'ingresso",
      scheda._el.programmi.get(TOTALE.entity_id).stato.textContent === "Ingresso in corso",
      scheda._el.programmi.get(TOTALE.entity_id).stato.textContent);
  }
  {
    // Prima della V0.8.59 nessun programma va in 'triggered': l'allarme in corso
    // si legge solo dal sensore generale, com'era prima. Senza questo ripiego la
    // fascia direbbe «memoria» mentre la sirena suona.
    const { scheda } = prepara({ allarme: "on", memorie: "on", totale: "armed_away",
      gatewayVecchio: true });
    verifica("gateway vecchio: l'allarme in corso si legge dal generale",
      scheda._el.banner.hidden === false
      && scheda._el.bannerTesto.textContent === "Allarme in corso",
      scheda._el.bannerTesto.textContent);
  }
  {
    // La riga del tastierino automatico non si offre dove non puo' funzionare:
    // su un gateway vecchio si aprirebbe a ogni inserimento.
    const { scheda } = prepara({ gatewayVecchio: true,
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] } });
    verifica("gateway vecchio: la riga del tastierino automatico non compare",
      scheda._el.dispositivo.sezione.hidden === true);
  }
  {
    const { scheda } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] } });
    verifica("CONTROPROVA gateway nuovo: la riga c'e'",
      scheda._el.dispositivo.sezione.hidden === false);
  }

  // 14. registro eventi
  {
    // Gateway piu' vecchio della V0.8.54: l'entita' non esiste e il blocco non
    // si vede, ma la scheda funziona come prima.
    const { scheda } = prepara({});
    verifica("registro assente: blocco nascosto e scheda viva",
      scheda._idRegistro === null && scheda._el.registro.sezione.hidden === true
      && scheda._el.programmi.size === 2,
      `id=${scheda._idRegistro}`);
  }
  {
    const EVENTI = [
      "07/10/26 07:09:13 Disin.  Utente 1 [GIOVANNI] Program. 2 [NOTTE] Monitor",
      "06/10/26 22:38:38 Accesso Disp. TCPIP",
      "06/10/26 20:41:45 Inser.  Utente 1 [GIOVANNI] Program. 2 [NOTTE] Tastiera 1",
      "riga senza data, come non dovrebbe mai arrivare",
    ];
    const { scheda } = prepara({
      registro: { eventi: EVENTI, totale: 312, aggiornato: "2026-10-07T19:43:35.342Z" },
    });
    const voce = scheda._el.registro;
    verifica("registro trovato dall'attributo, non dal nome dell'entita'",
      scheda._idRegistro === "sensor.un_nome_qualunque", String(scheda._idRegistro));
    verifica("registro: blocco visibile", voce.sezione.hidden === false);

    const righe = voce.lista.figli.filter((n) => n.className === "evento");
    verifica("registro: una riga per evento, nell'ordine ricevuto", righe.length === 4, String(righe.length));

    const pezzi = (riga) => riga.tutti().filter((n) => ["data", "ora", "cosa"].includes(n.className))
      .map((n) => n.textContent);
    verifica("registro: data e ora separate dalla descrizione, che resta com'e'",
      JSON.stringify(pezzi(righe[0])) === JSON.stringify([
        "07/10/26", "07:09:13", "Disin.  Utente 1 [GIOVANNI] Program. 2 [NOTTE] Monitor",
      ]), JSON.stringify(pezzi(righe[0])));
    verifica("registro: riga senza data mostrata tutta come descrizione",
      JSON.stringify(pezzi(righe[3])) === JSON.stringify([
        "", "", "riga senza data, come non dovrebbe mai arrivare",
      ]), JSON.stringify(pezzi(righe[3])));

    const icone = righe.map((r) => r.tutti().find((n) => n.className === "icona-evento").attributi.icon);
    verifica("registro: icona dalla prima parola, generica per il resto",
      JSON.stringify(icone) === JSON.stringify([
        "mdi:shield-off-outline", "mdi:account-key", "mdi:shield-lock", "mdi:information-outline",
      ]), JSON.stringify(icone));

    verifica("registro: «ultimi 4 di 312» quando il gateway ne ha di piu'",
      voce.conteggio.textContent === "ultimi 4 di 312", voce.conteggio.textContent);
    verifica("registro: la nota rimanda alla Dashboard del gateway",
      voce.nota.textContent.includes("Dashboard del gateway"), voce.nota.textContent);
  }
  {
    const { scheda } = prepara({ registro: { eventi: ["07/10/26 07:09:13 Disin.  Utente 1"], totale: 1 } });
    verifica("registro: con un evento solo si dice «1 evento»",
      scheda._el.registro.conteggio.textContent === "1 evento",
      scheda._el.registro.conteggio.textContent);
  }
  {
    const { scheda } = prepara({ registro: { eventi: [], totale: 0 } });
    const voce = scheda._el.registro;
    verifica("registro vuoto: lo dice e spiega perche' puo' esserlo",
      voce.conteggio.textContent === "nessun evento"
      && voce.lista.textContent.includes("entro un minuto"),
      `${voce.conteggio.textContent} | ${voce.lista.textContent}`);
  }
  {
    const { scheda } = prepara({ registro: { eventi: [], stato: "unavailable" } });
    verifica("registro non disponibile: non si finge che sia vuoto",
      scheda._el.registro.conteggio.textContent === "non disponibile",
      scheda._el.registro.conteggio.textContent);
  }

  // 15. memorie di allarme
  {
    const { scheda } = prepara({});
    verifica("gateway senza azzeramento: blocco memorie nascosto",
      scheda._el.memorie.sezione.hidden === true);
  }
  {
    const { scheda } = prepara({ memorie: "off" });
    const m = scheda._el.memorie;
    verifica("spia spenta: blocco visibile e scritta «nessuna»",
      m.sezione.hidden === false && m.stato.textContent === "nessuna", m.stato.textContent);
    verifica("spia spenta: il pulsante resta premibile",
      m.bottone.disabled === false);
  }
  {
    const { scheda } = prepara({ memorie: "on" });
    const m = scheda._el.memorie;
    verifica("spia accesa: «presenti», in tono di attenzione",
      m.stato.textContent === "presenti" && m.stato.dataset.tono === "attenzione"
      && m.sezione.dataset.memorie === "si",
      `${m.stato.textContent} ${m.stato.dataset.tono} ${m.sezione.dataset.memorie}`);
  }
  {
    const { scheda } = prepara({ memorie: "unavailable" });
    verifica("spia non disponibile: lo dice e lascia premere",
      scheda._el.memorie.stato.textContent === "spia non disponibile"
      && scheda._el.memorie.bottone.disabled === false,
      scheda._el.memorie.stato.textContent);
  }
  {
    // Si preme: prima la conferma, nessun comando.
    const { scheda, chiamate } = prepara({ memorie: "on" });
    scheda._el.memorie.bottone.click();
    verifica("azzeramento: prima la domanda, nessun comando",
      scheda._el.velo.hidden === false && chiamate.length === 0, String(chiamate.length));
    const testo = scheda._el.velo.textContent;
    verifica("la domanda dice quali memorie NON cadono",
      /manomissione, errore e guasto/.test(testo) && /codice installatore/.test(testo),
      testo.slice(0, 80));
    bottoni(scheda).find((b) => b.textContent === "Annulla").click();
    verifica("annullato: velo chiuso e nessun comando",
      scheda._el.velo.hidden === true && chiamate.length === 0);
  }
  {
    const { scheda, chiamate } = prepara({ memorie: "on" });
    scheda._el.memorie.bottone.click();
    bottoni(scheda).find((b) => b.textContent === "Azzera").click();
    await svuota();
    verifica("confermato: button.press sul pulsante del gateway",
      chiamate.length === 1 && chiamate[0].dominio === "button"
      && chiamate[0].servizio === "press"
      && chiamate[0].bersaglio.entity_id === "button.azzera_memorie",
      JSON.stringify(chiamate));
    verifica("confermato: si dice solo «comando inviato»",
      messaggio(scheda) === "Comando inviato", messaggio(scheda));

    // La spia si spegne: solo adesso si puo' dire che sono state azzerate.
    scheda.hass = {
      ...scheda._hass,
      states: { ...scheda._hass.states, "binary_sensor.memorie": stato("binary_sensor.memorie", "off") },
    };
    verifica("spia che si spegne: «memorie azzerate»",
      messaggio(scheda) === "Memorie azzerate", messaggio(scheda));
  }
  {
    // Spia gia' spenta: non si annuncia un successo che non si puo' vedere.
    const { scheda, chiamate } = prepara({ memorie: "off" });
    scheda._el.memorie.bottone.click();
    bottoni(scheda).find((b) => b.textContent === "Azzera").click();
    await svuota();
    verifica("spia gia' spenta: comando mandato ma nessun annuncio di successo",
      chiamate.length === 1 && messaggio(scheda) === "Comando inviato", messaggio(scheda));
  }

  // 16. spia «zone aperte» per programma
  {
    // Programma disinserito con due zone istantanee aperte: si dice quante e
    // quali, e il pulsante resta premibile — la centrale le esclude da se'.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: ["FINESTRA CUCINA", "FIN.BAGNO P.T."] }, 2: { stato: "off" } },
    });
    const riga = rigaProgramma(scheda, TOTALE);
    verifica("zone aperte: quante e quali, in evidenza",
      riga.testo === "2 zone aperte: FINESTRA CUCINA, FIN.BAGNO P.T." && riga.tono === "aperte",
      riga.testo);
    verifica("zone aperte: l'inserimento resta possibile",
      riga.bottone.hidden === false && riga.bottone.disabled === false);
    // Sulle righe dei programmi, non in tutta la radice: il foglio di stile
    // nomina l'esclusione in un commento, e li' e' una spiegazione per chi
    // legge il codice, non una promessa all'utente.
    verifica("zone aperte: non si promette l'esclusione",
      !/esclus/i.test(scheda._el.programmi.get(TOTALE.entity_id).riga.textContent));
  }
  {
    // Spenta: la riga resta pulita. Mai scrivere «tutto chiuso»: la spia conta
    // solo le istantanee, e una ritardata aperta la lascia spenta.
    const { scheda } = prepara({ totale: "disarmed", spie: { 1: { stato: "off" } } });
    const riga = rigaProgramma(scheda, TOTALE);
    verifica("spia spenta: niente sulla riga", riga.spia.hidden === true, riga.spia.textContent);
    // Sulla riga, non in tutta la scheda: il blocco delle zone ha una sua
    // scritta «Nessuna zona aperta», che li' e' giusta.
    verifica("spia spenta: nessun «tutto chiuso» sulla riga",
      !/chius|a posto|nessuna zona/i.test(
        scheda._el.programmi.get(TOTALE.entity_id).riga.textContent));
  }
  {
    // Scaduta per silenzio del gateway: lo si dice. Il silenzio non vale come
    // «si puo' inserire».
    const { scheda } = prepara({ totale: "disarmed", spie: { 1: { stato: "unavailable" } } });
    const riga = rigaProgramma(scheda, TOTALE);
    verifica("spia non disponibile: lo dice invece di tacere",
      riga.testo === "zone aperte: non noto" && riga.tono === "ignoto", riga.testo);
    verifica("spia non disponibile: l'inserimento resta possibile",
      riga.bottone.hidden === false && riga.bottone.disabled === false);
  }
  {
    // Gateway precedente alla V0.8.55: la spia non c'e' e non si vede nulla.
    const { scheda } = prepara({ totale: "disarmed" });
    const riga = rigaProgramma(scheda, TOTALE);
    verifica("gateway vecchio: nessuna riga della spia", riga.spia.hidden === true);
    verifica("gateway vecchio: niente 'undefined' nella scheda",
      !/undefined|non noto/i.test(scheda._radice.textContent));
  }
  {
    // Tante zone: non si allunga la riga all'infinito.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: ["UNO", "DUE", "TRE", "QUATTRO", "CINQUE"] } },
    });
    verifica("molte zone: elenco troncato con il conto del resto",
      rigaProgramma(scheda, TOTALE).testo === "5 zone aperte: UNO, DUE, TRE e altre 2",
      rigaProgramma(scheda, TOTALE).testo);
  }
  {
    // Tre nomi: si scrivono tutti, invece di troncarne uno per due parole.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: ["UNO", "DUE", "TRE"] } },
    });
    verifica("tre zone: nessun troncamento",
      rigaProgramma(scheda, TOTALE).testo === "3 zone aperte: UNO, DUE, TRE",
      rigaProgramma(scheda, TOTALE).testo);
  }
  {
    // Quattro: una sola avanza, e «e altre 1» non si legge in italiano.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: ["UNO", "DUE", "TRE", "QUATTRO"] } },
    });
    verifica("ne avanza una: «e un'altra», mai «e altre 1»",
      rigaProgramma(scheda, TOTALE).testo === "4 zone aperte: UNO, DUE, TRE e un'altra",
      rigaProgramma(scheda, TOTALE).testo);
  }
  {
    // La spia che si spegne deve far ridisegnare la riga: se finisse fuori
    // dalla firma degli stati, resterebbe scritto «2 zone aperte» con tutto
    // chiuso.
    const { scheda, casa, pubblica } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: ["UNO", "DUE"] } },
    });
    verifica("prima: la riga c'e'", rigaProgramma(scheda, TOTALE).testo.startsWith("2 zone"));
    casa.stati["binary_sensor.zoneap_1"] = stato("binary_sensor.zoneap_1", "off", {
      ...casa.stati["binary_sensor.zoneap_1"].attributes, zone_aperte: [], totale: 0,
    });
    pubblica();
    verifica("zone chiuse: la riga sparisce subito",
      rigaProgramma(scheda, TOTALE).spia.hidden === true,
      rigaProgramma(scheda, TOTALE).spia.textContent);
  }
  {
    // Una zona sola: in italiano, al singolare.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: ["PORTA INGRESSO"] } },
    });
    verifica("una sola: «1 zona aperta»",
      rigaProgramma(scheda, TOTALE).testo === "1 zona aperta: PORTA INGRESSO",
      rigaProgramma(scheda, TOTALE).testo);
  }
  {
    // Spia accesa ma senza l'elenco dei nomi (gateway parlante a meta'):
    // si dice il numero e basta, senza inventare nomi.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: [], totale: 3 } },
    });
    verifica("accesa senza nomi: solo il conto",
      rigaProgramma(scheda, TOTALE).testo === "3 zone aperte",
      rigaProgramma(scheda, TOTALE).testo);
  }
  {
    // Accesa con il conto a zero: lo stato ha scavalcato gli attributi. Mai
    // «0 zone aperte», che si contraddice, e mai la riga pulita, che direbbe
    // «tutto chiuso» mentre la spia dice il contrario.
    const { scheda } = prepara({
      totale: "disarmed",
      spie: { 1: { stato: "on", zone: [], totale: 0 } },
    });
    const riga = rigaProgramma(scheda, TOTALE);
    verifica("accesa a conto zero: si dice che non si sa, non «0 zone aperte»",
      riga.testo === "zone aperte: non noto" && riga.tono === "ignoto", riga.testo);
  }

  // 17. inserimento rifiutato dal gateway (modo 4 «rifiuta se ci sono zone aperte»)
  {
    // Il pulsante torna al suo posto e l'impianto resta disinserito: senza un
    // messaggio l'utente non ha modo di sapere perche'.
    const { scheda } = prepara({
      totale: "disarmed",
      notte: "armed_away",
      spie: { 1: { stato: "on", zone: ["FINESTRA CUCINA", "PORTAFINESTRA SALOTTO"] } },
      gateway: ({ servizio, rifiuta }) => {
        if (servizio === "alarm_arm_away") {
          rifiuta(1, "zone_aperte", 777, { zone_aperte: ["FINESTRA CUCINA", "PORTAFINESTRA SALOTTO"] });
        }
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("inserimento rifiutato: si dice quali zone",
      messaggio(scheda) === "Totale: non inserito, 2 zone aperte: FINESTRA CUCINA, PORTAFINESTRA SALOTTO",
      messaggio(scheda));
  }
  {
    // Rifiuto senza l'elenco dei nomi: si dice comunque che non e' inserito.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away",
      gateway: ({ servizio, rifiuta }) => {
        if (servizio === "alarm_arm_away") rifiuta(1, "zone_aperte", 778);
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("rifiuto senza nomi: niente elenco inventato",
      messaggio(scheda) === "Totale: non inserito: ci sono zone aperte", messaggio(scheda));
  }
  {
    // Inserimento riuscito: nessun messaggio. Il silenzio e' la risposta giusta
    // quando la riga del programma dice gia' «Inserito».
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away",
      gateway: ({ servizio, cambia }) => {
        if (servizio === "alarm_arm_away") cambia(TOTALE.entity_id, "armed_away");
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("inserimento riuscito: nessun messaggio", messaggio(scheda) === "", messaggio(scheda));
  }
  {
    // Un rifiuto VECCHIO, gia' nella mappa prima del comando, non va scambiato
    // per la risposta a questo tentativo: stesso ts, stessa storia di prima.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away",
      rifiuti: { 1: { esito: "zone_aperte", programma: 1, ts: 500, zone_aperte: ["VECCHIA"] } },
      gateway: () => {},
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("rifiuto vecchio: non si annuncia", messaggio(scheda) === "", messaggio(scheda));
  }

  // 17-bis. esiti della V0.8.56 sull'argomento dei rifiuti
  {
    // Il gateway conferma di aver preso il comando mentre la centrale si
    // disinserisce. Prima della 0.8.56 su quell'argomento passavano solo i
    // fallimenti: letto alla vecchia maniera, un successo diventava
    // «il gateway non ha eseguito il comando (accettato)».
    const { scheda } = prepara({
      gateway: ({ servizio, rifiuta, cambia }) => {
        if (servizio !== "alarm_disarm") return;
        rifiuta(1, "accettato", 1200, { ok: true, messaggio: "Totale: comando accettato" });
        cambia(TOTALE.entity_id, "disarmed");
      },
    });
    digita(scheda, "1234");
    await disinserisci(scheda, [TOTALE], 2500);
    verifica("esito con ok: il disinserimento riesce lo stesso",
      messaggio(scheda) === "Disinserito", messaggio(scheda));
  }
  {
    // Un esito nuovo che la scheda non conosce: si mostra la frase del gateway
    // invece del testo generico con il nome in codice.
    const { scheda } = prepara({
      gateway: ({ rifiuta }) => rifiuta(1, "centrale_occupata", 1300,
        { ok: false, messaggio: "La centrale e' occupata, riprova fra poco" }),
    });
    digita(scheda, "1234");
    await disinserisci(scheda, [TOTALE]);
    verifica("esito sconosciuto con messaggio: parla il gateway",
      messaggio(scheda) === "La centrale e' occupata, riprova fra poco", messaggio(scheda));
  }
  {
    // Le nostre frasi restano quelle tarate: il messaggio del gateway non
    // scavalca un testo che conosciamo.
    const { scheda } = prepara({
      gateway: ({ rifiuta }) => rifiuta(1, "codice_errato", 1400,
        { ok: false, messaggio: "Codice non valido (gateway)" }),
    });
    digita(scheda, "9999");
    await disinserisci(scheda, [TOTALE]);
    verifica("esito conosciuto: vince la frase della scheda",
      messaggio(scheda) === "Codice errato", messaggio(scheda));
  }
  {
    // Inserimento: la conferma del gateway non deve aprire il dialogo.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away", scavalco: true,
      gateway: ({ servizio, rifiuta }) => {
        if (servizio === "alarm_arm_away") {
          rifiuta(1, "accettato", 1500, { ok: true, messaggio: "Totale inserito" });
        }
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("inserimento accettato: nessun dialogo e nessun allarme",
      scheda._el.velo.hidden === true && messaggio(scheda) === "", messaggio(scheda));
  }

  {
    // Inserimento di cui non si sa niente: la centrale accetta la trama e non
    // si inserisce, oppure la coda del gateway ha perso il comando. Dopo un
    // 'accettato' non arriva piu' nulla (confermato dal gateway il 09/10), e
    // nemmeno lo stato cambia. Si dice che non c'e' conferma, MAI «non
    // inserito»: sono due cose diverse per chi le legge.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away",
      gateway: ({ servizio, rifiuta }) => {
        if (servizio === "alarm_arm_away") {
          rifiuta(1, "accettato", 1600, { ok: true, messaggio: "Totale: comando accettato" });
        }
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(2000);
    verifica("accettato ma niente: a meta' attesa ancora nessun annuncio",
      messaggio(scheda) === "", messaggio(scheda));
    await avanza(20000);
    verifica("scaduta l'attesa: «nessuna conferma», non «non inserito»",
      messaggio(scheda) === "Totale: nessuna conferma dalla centrale", messaggio(scheda));
  }
  {
    // Lo stesso inserimento, ma riuscito: la riga del programma lo dice gia',
    // e un messaggio in piu' sarebbe rumore.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away",
      gateway: ({ servizio, cambia }) => {
        if (servizio === "alarm_arm_away") cambia(TOTALE.entity_id, "armed_away");
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(20000);
    verifica("inserimento riuscito: nessun «nessuna conferma»",
      messaggio(scheda) === "", messaggio(scheda));
  }

  // 18. lo scavalco, dentro il rifiuto e solo li'
  const rifiutaZone = (ts) => ({ servizio, rifiuta, cambia }) => {
    if (servizio === "alarm_arm_away") rifiuta(1, "zone_aperte", ts, { zone_aperte: ["FIN.BAGNO P.T."] });
    if (servizio === "turn_on") cambia("switch.consenti", "on");
  };
  {
    // Rifiutato: si apre il dialogo con il motivo e le due scelte.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away", scavalco: true, gateway: rifiutaZone(900),
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    const testo = scheda._el.velo.textContent;
    verifica("rifiuto: si apre il dialogo con i nomi delle zone",
      scheda._el.velo.hidden === false && testo.includes("Totale non inserito")
      && testo.includes("FIN.BAGNO P.T."), testo.slice(0, 90));
    verifica("rifiuto: le due scelte, Annulla e Inserisci comunque",
      scheda._el.dialogo.azioni.figli.map((b) => b.textContent).join("|")
        === "Annulla|Inserisci comunque",
      scheda._el.dialogo.azioni.figli.map((b) => b.textContent).join("|"));
    verifica("rifiuto: il dialogo avverte che le zone restano escluse",
      /fuori sorveglianza/i.test(testo));
  }
  {
    // Annulla: niente comandi, e l'impianto resta disinserito.
    const { scheda, chiamate } = prepara({
      totale: "disarmed", notte: "armed_away", scavalco: true, gateway: rifiutaZone(904),
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    chiamate.length = 0;
    azioneDialogo(scheda, "Annulla").click();
    await svuota();
    await avanza(1000);
    verifica("rifiuto annullato: dialogo chiuso e nessun comando",
      scheda._el.velo.hidden === true && chiamate.length === 0, String(chiamate.length));
  }
  {
    // Prima l'interruttore, poi il comando: all'incontrario l'inserimento
    // arriverebbe al gateway mentre lo scavalco e' ancora spento.
    const { scheda, chiamate } = prepara({
      totale: "disarmed", notte: "armed_away", scavalco: true, gateway: rifiutaZone(901),
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    chiamate.length = 0;
    azioneDialogo(scheda, "Inserisci comunque").click();
    await svuota();
    await avanza(4000);
    const ordine = chiamate.map((c) => `${c.dominio}.${c.servizio}`);
    verifica("scavalco: prima turn_on, poi l'inserimento",
      ordine[0] === "switch.turn_on" && ordine[1] === "alarm_control_panel.alarm_arm_away"
      && ordine.length === 2, ordine.join(" -> "));
  }
  {
    // Lo scavalco non si vede quando il rifiuto e' di un altro tipo: il codice
    // errato non si aggira accendendo un interruttore.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away", scavalco: true,
      gateway: ({ servizio, rifiuta }) => {
        if (servizio === "alarm_arm_away") rifiuta(1, "codice_errato", 902);
      },
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("rifiuto di altro tipo: nessun dialogo, solo il messaggio",
      scheda._el.velo.hidden === true && messaggio(scheda) === "Totale: Codice errato",
      messaggio(scheda));
  }
  {
    // Gateway senza l'interruttore: si dice il rifiuto e basta, senza offrire
    // una via d'uscita che non esiste.
    const { scheda } = prepara({
      totale: "disarmed", notte: "armed_away", gateway: rifiutaZone(903),
    });
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("gateway senza scavalco: solo il messaggio",
      scheda._el.velo.hidden === true
      && messaggio(scheda) === "Totale: non inserito, 1 zona aperta: FIN.BAGNO P.T.",
      messaggio(scheda));
  }
  {
    // A riposo non c'e': non deve essere un pulsante che si preme per
    // abitudine, e fuori da un rifiuto non ha senso.
    const { scheda } = prepara({ totale: "disarmed", notte: "armed_away", scavalco: true });
    verifica("senza rifiuto: nessun dialogo aperto", scheda._el.velo.hidden === true);
  }

  // 19. il tastierino automatico in preallarme
  {
    // Spento sull'impianto: la riga non c'e'. Nessuno si trova un'opzione in
    // piu' dopo un aggiornamento.
    const { scheda } = prepara({});
    verifica("impianto senza la funzione: nessuna riga",
      scheda._el.dispositivo.sezione.hidden === true);
  }
  {
    // Acceso sull'impianto ma non su questo dispositivo.
    const { scheda } = prepara({ tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] } });
    const d = scheda._el.dispositivo;
    verifica("acceso sull'impianto: la riga compare, spenta qui",
      d.sezione.hidden === false && d.bottone.textContent === "Abilita",
      d.bottone.textContent);
    verifica("non abilitato qui: lo dice chiaro",
      /Non abilitato su questo dispositivo/.test(d.stato.textContent), d.stato.textContent);
  }
  {
    // Utente senza diritti: la scheda lo dice, invece di mandare una chiamata
    // destinata a tornare indietro con un errore di autorizzazione. Il
    // controllo sta in cima a _commutaDispositivo, quindi vale anche per la
    // disabilitazione.
    const { scheda, chiamate } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] },
      amministratore: false,
    });
    scheda._el.dispositivo.bottone.click();
    verifica("non amministratore: nessun comando parte",
      chiamate.length === 0, String(chiamate.length));
    verifica("non amministratore: la scheda spiega perche'",
      scheda._el.velo.hidden === false
      && /amministratore/i.test(scheda._el.velo.textContent),
      scheda._el.velo.textContent.slice(0, 120));
    const campi = scheda._el.dialogo.corpo.tutti().filter((n) => n.className === "campo-nome");
    verifica("non amministratore: non chiede nemmeno il nome",
      campi.length === 0, String(campi.length));
  }
  {
    // Si accende: prima la domanda con il nome, poi il servizio.
    const { scheda, chiamate } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] },
    });
    scheda._el.dispositivo.bottone.click();
    verifica("accensione: prima si chiede, e nessun comando parte",
      scheda._el.velo.hidden === false && chiamate.length === 0, String(chiamate.length));
    const testo = scheda._el.velo.textContent;
    verifica("la domanda dice che vale solo qui, e non si dilunga",
      /vale solo per questo dispositivo\./.test(testo)
      && !/senza averne diritto/.test(testo), testo.slice(0, 120));
    const campo = scheda._el.dialogo.corpo.tutti().find((n) => n.className === "campo-nome");
    campo.value = "  Tablet ingresso  ";
    azioneDialogo(scheda, "Abilita").click();
    await svuota();
    verifica("si registra con nome ripulito e identificativo generato",
      chiamate.length === 1
      && chiamate[0].servizio === "registra_dispositivo"
      && chiamate[0].dati.nome === "Tablet ingresso"
      && /^[0-9a-f]{16}$/.test(chiamate[0].dati.dispositivo_id),
      JSON.stringify(chiamate[0] && chiamate[0].dati));
    verifica("l'identita' resta su questo dispositivo",
      JSON.parse(contesto.localStorage.getItem("nexus_tecnoalarm_dispositivo")).nome
        === "Tablet ingresso");
  }
  {
    // Senza nome digitato non si resta senza: un ripiego c'e'.
    const { scheda, chiamate } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] },
    });
    scheda._el.dispositivo.bottone.click();
    azioneDialogo(scheda, "Abilita").click();
    await svuota();
    verifica("nome vuoto: ripiego", chiamate[0].dati.nome === "Dispositivo",
      chiamate[0].dati.nome);
  }
  {
    // Abilitato: l'elenco che arriva dal server contiene il nostro
    // identificativo. E' il server a decidere, non il dispositivo.
    const { scheda } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: ["0102030405060708"] },
    });
    contesto.localStorage.setItem("nexus_tecnoalarm_dispositivo",
      JSON.stringify({ id: "0102030405060708", nome: "Tablet ingresso" }));
    scheda._firmaStati = null;
    scheda._aggiorna();
    const d = scheda._el.dispositivo;
    verifica("abilitato: il pulsante lo dice e si vede il nome",
      d.bottone.textContent === "Disabilita" && /Tablet ingresso/.test(d.stato.textContent),
      d.stato.textContent);
  }
  {
    // Revocato dalle opzioni mentre il tablet e' dall'altra parte della casa:
    // il dispositivo lo scopre subito, perche' l'elenco e' del server.
    const { scheda } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] },
    });
    contesto.localStorage.setItem("nexus_tecnoalarm_dispositivo",
      JSON.stringify({ id: "0102030405060708", nome: "Tablet ingresso" }));
    scheda._firmaStati = null;
    scheda._aggiorna();
    verifica("identita' locale ma non nell'elenco: non e' abilitato",
      scheda._el.dispositivo.bottone.textContent === "Abilita");
    // E lo dice in modo diverso da «qui non sei mai stato abilitato»: e' la
    // frase che la sera dell'11/10/2026 avrebbe spiegato subito cos'era
    // successo, invece di far sembrare che si fosse spento da solo.
    verifica("e lo dice: registrato, ma non piu' fra gli abilitati",
      scheda._el.dispositivo.stato.textContent
        === "Registrato come «Tablet ingresso», ma non piu' fra i dispositivi abilitati.",
      scheda._el.dispositivo.stato.textContent);
  }
  {
    // Nessuna identita' in memoria: la frase e' l'altra.
    const { scheda } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: [] },
    });
    verifica("CONTROPROVA senza identita': la frase e' quella di sempre",
      scheda._el.dispositivo.stato.textContent === "Non abilitato su questo dispositivo.",
      scheda._el.dispositivo.stato.textContent);
  }
  {
    // Si spegne: anche qui prima la domanda.
    const { scheda, chiamate } = prepara({
      tastierino: { tastierino_preallarme: true, dispositivi_preallarme: ["0102030405060708"] },
    });
    contesto.localStorage.setItem("nexus_tecnoalarm_dispositivo",
      JSON.stringify({ id: "0102030405060708", nome: "Tablet ingresso" }));
    scheda._firmaStati = null;
    scheda._aggiorna();
    scheda._el.dispositivo.bottone.click();
    azioneDialogo(scheda, "Disabilita").click();
    await svuota();
    verifica("spegnimento: si dimentica e si revoca",
      chiamate.length === 1
      && chiamate[0].servizio === "dimentica_dispositivo"
      && chiamate[0].dati.dispositivo_id === "0102030405060708"
      && contesto.localStorage.getItem("nexus_tecnoalarm_dispositivo") === null,
      JSON.stringify(chiamate[0] && chiamate[0].dati));
  }
  {
    // Modalita' «solo dialogo»: la scheda che il guardiano monta sopra una
    // pagina qualunque non disegna nulla di suo.
    timer.length = 0;
    const scheda = new Scheda();
    scheda.setConfig({ entity: MAPPA, solo_dialogo: true });
    scheda.hass = {
      states: { [MAPPA]: statoMappa({}),
        [TOTALE.entity_id]: stato(TOTALE.entity_id, "pending"),
        [NOTTE.entity_id]: stato(NOTTE.entity_id, "disarmed") },
      formatEntityState: (s) => s.state,
      callService: async () => {},
    };
    verifica("solo dialogo: niente programmi, niente zone, niente registro",
      scheda._radice.tutti().filter((n) => n.className === "prog").length === 0
      && scheda._radice.tutti().filter((n) => n.className === "tessera").length === 0);
    verifica("solo dialogo: il velo c'e' ed e' chiuso",
      scheda._el.dialogo && scheda._el.velo.hidden === true);
    scheda._chiediDisinserimento(TOTALE);
    verifica("solo dialogo: il tastierino si apre lo stesso",
      scheda._el.velo.hidden === false
      && scheda._radice.tutti().filter((n) => n.className && n.className.includes("tasto")).length === 12);
  }

  // 19. mappa senza centrale
  {
    timer.length = 0;
    const scheda = new Scheda();
    scheda.setConfig({ entity: MAPPA });
    scheda.hass = {
      states: { [MAPPA]: stato(MAPPA, "0", { ruolo: "mappa_allarme", dispositivo_trovato: false }) },
      formatEntityState: (s) => s.state,
      callService: async () => {},
    };
    const testo = scheda._radice.textContent;
    verifica("centrale non pubblicata: avviso che spiega cosa controllare",
      testo.includes("Nessuna centrale Tecnoalarm"), testo.slice(0, 80));
  }

  // 20. la mappa che sparisce: un minuto di assenza non e' un guasto
  {
    // Una discovery ripubblicata distrugge e ricrea le entita': 55 secondi
    // misurati sul campo. Prima la scheda si cancellava e diventava un riquadro
    // rosso, che su un tablet a muro si legge «l'antifurto e' giu'».
    const { scheda, casa, pubblica } = prepara({});
    const programmiPrima = scheda._el.programmi.size;
    delete casa.stati[MAPPA];
    pubblica();
    verifica("mappa sparita: la scheda resta in piedi",
      scheda._el !== null && scheda._el.programmi.size === programmiPrima,
      String(scheda._el && scheda._el.programmi.size));
    // Con il comportamento vecchio `_el` qui e' null: si riporta invece di
    // morire, o le prove dopo questa non verrebbero nemmeno eseguite.
    verifica("mappa sparita: lo dice con una riga d'attesa, non col rosso",
      Boolean(scheda._el) && scheda._el.attesa.hidden === false
      && scheda._el.attesa.textContent.includes("In attesa dei dati")
      && scheda._el.card.hasAttribute("data-attesa"),
      scheda._el ? scheda._el.attesa.textContent : "scheda cancellata");

    // Torna prima della scadenza: si riprende senza che sia successo niente.
    casa.stati[MAPPA] = statoMappa();
    pubblica();
    verifica("mappa tornata: via la riga d'attesa",
      scheda._el.attesa.hidden === true
      && scheda._el.card.hasAttribute("data-attesa") === false);
    await avanza(120000);
    verifica("e l'avviso non arriva piu', perche' l'attesa e' stata annullata",
      scheda._el !== null);
  }
  {
    // Se invece non torna, dopo novanta secondi va detto.
    const { scheda, casa, pubblica } = prepara({});
    delete casa.stati[MAPPA];
    pubblica();
    await avanza(89000);
    verifica("a 89 secondi si aspetta ancora", scheda._el !== null);
    await avanza(2000);
    verifica("dopo i novanta secondi arriva l'avviso",
      scheda._el === null && scheda._radice.textContent.includes("non trovata"),
      scheda._radice.textContent.slice(0, 60));
  }
  {
    // Mai vista: e' un'entita' sbagliata nello YAML, e chi la sta scrivendo
    // deve vederlo subito, non dopo un minuto e mezzo.
    // 24. L'impianto che cresce: una zona programmata in centrale arriva nella
    // mappa, e la scheda deve rifare le tessere da sola. E' la promessa del
    // README («una zona aggiunta compare da sola, una tolta sparisce») e sta in
    // piedi sulla firma della struttura: senza una prova, una modifica
    // distratta a quella firma la toglierebbe in silenzio.
    const { scheda, casa, pubblica } = prepara({});
    const primeZone = scheda._el.zone.size;
    const primiProgrammi = scheda._el.programmi.size;
    const NUOVA = "binary_sensor.finestra_studio";
    casa.stati[NUOVA] = stato(NUOVA, "off", { device_class: "window" });
    const mappaVecchia = casa.stati[MAPPA];
    casa.stati[MAPPA] = stato(MAPPA, mappaVecchia.state, {
      ...mappaVecchia.attributes,
      zone: [...mappaVecchia.attributes.zone,
             { numero: 3, entity_id: NUOVA, nome: "Finestra studio", area: "Studio", piano: "Primo piano" }],
    });
    pubblica();
    verifica("una zona aggiunta compare da sola, senza toccare la plancia",
      scheda._el.zone.size === primeZone + 1 && scheda._el.zone.has(NUOVA)
      && scheda._el.programmi.size === primiProgrammi,
      `zone ${primeZone} -> ${scheda._el.zone.size}`);
    verifica("e la zona nuova si disegna con il suo nome",
      Boolean(scheda._el.zone.get(NUOVA))
      && /Finestra studio/.test(scheda._el.zone.get(NUOVA).tessera.textContent),
      scheda._el.zone.get(NUOVA) ? scheda._el.zone.get(NUOVA).tessera.textContent.slice(0, 60) : "assente");
  }
  {
    const { scheda } = prepara({ config: { entity: "sensor.non_esiste_proprio" } });
    verifica("entita' mai vista: avviso subito, senza aspettare",
      scheda._el === null
      && scheda._radice.textContent.includes("sensor.non_esiste_proprio"),
      scheda._radice.textContent.slice(0, 70));
  }
  {
    // 20. la riga della tastiera remota.
    // Integrazione precedente alla 2.9.0: la mappa non dice qual e'
    // l'interruttore, e la riga non esiste. Nessun pulsante che comanda
    // un'entita' indovinata.
    const { scheda } = prepara({});
    verifica("mappa senza interruttore: nessuna riga della tastiera",
      scheda._el.tastiera.sezione.hidden === true);
  }
  {
    // Accesa: il pulsante la spegne, e la riga e' marcata attiva.
    const { scheda } = prepara({ tastiera: "on" });
    const t = scheda._el.tastiera;
    verifica("tastiera accesa: la riga c'e' e il pulsante dice Spegni",
      t.sezione.hidden === false && t.bottone.textContent === "Spegni"
      && t.riga.hasAttribute("data-attivo")
      && /Accesa/.test(t.stato.textContent), t.stato.textContent);
  }
  {
    // Il pulsante commuta l'interruttore vero, con l'entita' che dice la mappa.
    const { scheda, chiamate } = prepara({ tastiera: "on" });
    scheda._el.tastiera.bottone.click();
    await svuota();
    verifica("il pulsante commuta l'interruttore della mappa",
      chiamate.length === 1 && chiamate[0].dominio === "switch"
      && chiamate[0].servizio === "toggle"
      && chiamate[0].dati.entity_id === "switch.tecnoalarm_tastiera_remota",
      JSON.stringify(chiamate[0] || null));
  }
  {
    // Spenta: il pulsante la riaccende. E' l'unica strada di ritorno per chi
    // ha nascosto la card della tastiera quando l'interruttore e' spento.
    const { scheda } = prepara({ tastiera: "off" });
    const t = scheda._el.tastiera;
    verifica("tastiera spenta: il pulsante dice Accendi e la riga non e' attiva",
      t.bottone.textContent === "Accendi" && t.riga.hasAttribute("data-attivo") === false
      && /Spenta/.test(t.stato.textContent), t.stato.textContent);
  }
  {
    // Non disponibile non e' spenta: mentre l'integrazione si ricarica il
    // pulsante non deve fingere di sapere da che parte sta l'interruttore.
    const { scheda } = prepara({ tastiera: "unavailable" });
    const t = scheda._el.tastiera;
    verifica("interruttore non disponibile: pulsante spento e lo dice",
      t.sezione.hidden === false && t.bottone.disabled === true
      && /non disponibile/.test(t.stato.textContent), t.stato.textContent);
  }
  {
    // 23. I due versi della disponibilita'.
    //
    // Il gateway non dichiara nessun testamento MQTT (misurato dalla sessione
    // del gateway il 17/10): se muore, Home Assistant tiene l'ULTIMO valore e
    // il pannello continua a dire «tutte chiuse». Lo stanno aggiungendo. Queste
    // prove stanno dall'altra parte del filo: loro provano che il gateway
    // pubblica la disponibilita' giusta, qui si prova che la scheda la legge
    // come ci aspettiamo - nei DUE versi, perche' il modo di sbagliare non e'
    // «non funziona», e' «l'argomento e' storto e tutto risulta assente».
    const { scheda } = prepara({ totale: "disarmed", notte: "armed_away", porta: "off" });
    const programmi = [...scheda._el.programmi.values()];
    const zone = [...scheda._el.zone.values()];
    const telecomandi = [...scheda._el.telecomandi.values()];
    verifica("gateway vivo: nessun programma, zona o telecomando risulta assente",
      programmi.every((v) => v.riga.dataset.stato !== "assente")
      && zone.every((v) => v.tessera.hasAttribute("data-assente") === false)
      && telecomandi.every((v) => v.tessera.hasAttribute("data-assente") === false));
  }
  {
    // Gateway giu' con il testamento pubblicato: ogni entita' della centrale
    // diventa «non disponibile» in un colpo solo.
    const { scheda, casa, pubblica } = prepara({ totale: "disarmed", notte: "armed_away", porta: "off" });
    for (const id of [TOTALE.entity_id, NOTTE.entity_id, "binary_sensor.porta",
                      "binary_sensor.finestra", "switch.luce", "binary_sensor.allarme"]) {
      casa.stati[id] = stato(id, "unavailable", casa.stati[id].attributes);
    }
    pubblica();
    verifica("gateway giu': la scheda resta in piedi", scheda._el !== null);
    const programmi = [...scheda._el.programmi.values()];
    const zone = [...scheda._el.zone.values()];
    verifica("gateway giu': ogni programma dice «assente»",
      programmi.length === 2 && programmi.every((v) => v.riga.dataset.stato === "assente"));
    verifica("gateway giu': ogni zona e' marcata assente e resta A VISTA",
      zone.length === 2
      && zone.every((v) => v.tessera.hasAttribute("data-assente") && v.tessera.hidden === false),
      zone.map((v) => v.tessera.hidden).join(","));
    verifica("gateway giu': i telecomandi non si possono premere",
      [...scheda._el.telecomandi.values()].every((v) => v.tessera.disabled === true));

    // La riga di riepilogo non deve dire quello che non sa: senza letture
    // «tutte chiuse» e' una bugia, ed e' la frase che fa chiudere la pagina
    // senza controllare.
    const conteggio = scheda._el.conteggioZone.textContent;
    verifica("gateway giu': il riepilogo non dice «tutte chiuse»",
      !/tutte chiuse/.test(conteggio), conteggio);
    verifica("gateway giu': il riepilogo dice che non ha letto niente",
      /nessuna lettura/.test(conteggio), conteggio);
  }
  {
    // Il verso intermedio, che e' quello che si vede davvero quando il gateway
    // ritira una zona sola: le altre si leggono, quella no, e la riga non deve
    // spacciare per chiuse sedici zone quando ne ha lette quindici.
    const { scheda, casa, pubblica } = prepara({ porta: "off" });
    casa.stati["binary_sensor.finestra"] = stato("binary_sensor.finestra", "unavailable",
      casa.stati["binary_sensor.finestra"].attributes);
    pubblica();
    const conteggio = scheda._el.conteggioZone.textContent;
    verifica("una zona non letta: il riepilogo conta solo quelle lette",
      /^1 chiuse su 2/.test(conteggio), conteggio);
  }
  {
    // Controllo di sanita': con tutte lette e chiuse la frase di sempre resta.
    const { scheda } = prepara({ porta: "off" });
    verifica("tutte lette e chiuse: il riepilogo dice ancora «tutte chiuse»",
      /tutte chiuse/.test(scheda._el.conteggioZone.textContent),
      scheda._el.conteggioZone.textContent);
  }
  {
    // Il difetto del 15/10. La scheda ridisegna solo quando cambia la FIRMA
    // degli stati che guarda, e li' dentro l'interruttore non c'era: premendo
    // il pulsante l'interruttore cambiava davvero, ma la riga restava indietro
    // fino a quando non si usciva e si rientrava nella plancia.
    const { scheda, casa, pubblica } = prepara({ tastiera: "off" });
    verifica("prima: il pulsante dice Accendi",
      scheda._el.tastiera.bottone.textContent === "Accendi");
    casa.stati["switch.tecnoalarm_tastiera_remota"] = stato("switch.tecnoalarm_tastiera_remota", "on");
    pubblica();
    verifica("l'interruttore cambia: la riga si aggiorna senza uscire dalla plancia",
      scheda._el.tastiera.bottone.textContent === "Spegni"
      && scheda._el.tastiera.riga.hasAttribute("data-attivo"),
      scheda._el.tastiera.bottone.textContent);
  }
  {
    // 21. Quello che porta il gateway 0.8.62: le entita' che l'impianto non ha
    // vengono RITIRATE con una discovery vuota, e spariscono. Fra il ritiro e
    // la mappa nuova c'e' una finestra in cui la mappa nomina ancora qualcosa
    // che non esiste piu': li' la scheda deve dire «assente», non rompersi.
    const { scheda, casa, pubblica } = prepara({ totale: "disarmed", notte: "armed_away" });
    delete casa.stati[NOTTE.entity_id];
    pubblica();
    const voce = scheda._el.programmi.get(NOTTE.entity_id);
    verifica("programma ritirato: la riga lo dice e la scheda resta in piedi",
      scheda._el !== null && voce.riga.dataset.stato === "assente"
      && scheda._el.programmi.get(TOTALE.entity_id).riga.dataset.stato === "disinserito",
      voce.riga.dataset.stato);
  }
  {
    // Un telecomando mai configurato su quell'impianto: tessera marcata e
    // spenta, non un pulsante che manda comandi nel vuoto.
    const { scheda, casa, pubblica } = prepara({});
    delete casa.stati["switch.luce"];
    pubblica();
    const voce = scheda._el.telecomandi.get("switch.luce");
    verifica("telecomando ritirato: tessera assente e non premibile",
      voce.tessera.hasAttribute("data-assente") === true && voce.tessera.disabled === true);
  }
  {
    // Una zona ritirata non e' una zona chiusa: resta a vista fra quelle da
    // verificare, perche' non sapere com'e' e' gia' un motivo per guardarla.
    const { scheda, casa, pubblica } = prepara({ porta: "off" });
    delete casa.stati["binary_sensor.porta"];
    pubblica();
    const voce = scheda._el.zone.get("binary_sensor.porta");
    verifica("zona ritirata: tessera assente, a vista anche col filtro, scheda viva",
      scheda._el !== null && voce.tessera.hasAttribute("data-assente") === true
      && voce.tessera.hidden === false);
  }
  {
    // 22. Lo scavalco a «unknown»: con la 0.8.62 lo stato viene pubblicato
    // senza retain, quindi dopo un riavvio di Home Assistant quell'interruttore
    // puo' non avere valore. Non e' un guasto, e soprattutto non deve togliere
    // la via d'uscita: la scheda guarda se la mappa DICHIARA l'interruttore,
    // non che stato ha.
    const { scheda, casa, pubblica } = prepara({
      totale: "disarmed", notte: "armed_away", scavalco: true, gateway: rifiutaZone(905),
    });
    casa.stati["switch.consenti"] = stato("switch.consenti", "unknown");
    pubblica();
    scheda._el.programmi.get(TOTALE.entity_id).bottone.click();
    await svuota();
    await avanza(1500);
    verifica("scavalco senza stato: il dialogo offre lo stesso «Inserisci comunque»",
      Boolean(azioneDialogo(scheda, "Inserisci comunque")));
  }

  // -------------------------------------------------------------------------
  // Guasti e batterie (gateway 0.8.86)
  // -------------------------------------------------------------------------
  {
    // La mappa e gli stati come li ha la TP8-88 di prova il 31/12/2026: la
    // batteria della sirena bus 1 e' bassa, e con lei si accendono la spia
    // generale della batteria e quella dei guasti.
    const B = "binary_sensor.centrale_tecnoalarm_";
    const attributiSirena = {
      dispositivo: "Sirena bus 1", famiglia: "sirena_bus", numero: 1,
      presenza: "presente", segnalazioni: ["batteria bassa"],
    };
    const tranquillo = (nome, famiglia, numero, extra = {}) => ({
      dispositivo: nome, famiglia, numero, presenza: "presente", segnalazioni: [], ...extra,
    });
    const mappaGuasti = {
      generali: {
        guasto: `${B}guasto_generale`,
        batteria: `${B}batteria_bassa_generale`,
        rete: `${B}mancanza_rete_generale`,
      },
      dispositivi: [
        { chiave: "centrale", famiglia: "centrale", numero: null, nome: "Centrale",
          entita: { batteria: `${B}batteria_centrale`, rete: `${B}mancanza_rete_centrale` } },
        { chiave: "sirena_bus_1", famiglia: "sirena_bus", numero: 1, nome: "Sirena bus 1",
          entita: { batteria: `${B}batteria_sirena_bus_1`, guasto: `${B}guasto_sirena_bus_1` } },
        ...[1, 2, 3].map((n) => ({
          chiave: `modulo_${n}`, famiglia: "modulo", numero: n, nome: `Modulo di ingresso ${n}`,
          entita: { guasto: `${B}guasto_modulo_di_ingresso_${n}` },
        })),
      ],
    };
    const statiVeri = () => ({
      [`${B}guasto_generale`]: ["on", { device_class: "problem" }],
      [`${B}batteria_bassa_generale`]: ["on", { device_class: "problem" }],
      [`${B}mancanza_rete_generale`]: ["off", { device_class: "problem" }],
      [`${B}batteria_centrale`]: ["off", tranquillo("Centrale", "centrale", 1)],
      [`${B}mancanza_rete_centrale`]: ["off", tranquillo("Centrale", "centrale", 1)],
      [`${B}batteria_sirena_bus_1`]: ["on", attributiSirena],
      [`${B}guasto_sirena_bus_1`]: ["off", attributiSirena],
      ...Object.fromEntries([1, 2, 3].map((n) => [
        `${B}guasto_modulo_di_ingresso_${n}`,
        ["off", tranquillo(`Modulo di ingresso ${n}`, "modulo", n, { alimentato: false })],
      ])),
    });
    const righe = (scheda) => scheda._el.guasti.elenco.figli.map((riga) => ({
      nome: riga.figli[1].figli[0].textContent,
      testo: riga.figli[1].figli[1].textContent,
      icona: riga.figli[0].getAttribute("icon"),
    }));
    const cambiaStato = (casa, id, valore, attributi) => {
      casa.stati[id] = stato(id, valore, attributi || casa.stati[id].attributes);
    };

    {
      const { scheda, casa, pubblica } = prepara({ guasti: { mappa: mappaGuasti, stati: statiVeri() } });
      const sezione = scheda._el.guasti.sezione;
      verifica("guasti: la batteria bassa della sirena apre la sezione", sezione.hidden === false);
      verifica("guasti: una riga sola, del dispositivo, con il testo del gateway",
        JSON.stringify(righe(scheda)) === JSON.stringify([
          { nome: "Sirena bus 1", testo: "Batteria bassa", icona: "mdi:battery-alert-variant-outline" },
        ]), JSON.stringify(righe(scheda)));
      verifica("guasti: le spie generali tacciono se un dispositivo spiega il guasto",
        !righe(scheda).some((r) => r.nome === "Segnalazione generale"));
      verifica("guasti: conteggio dei dispositivi",
        scheda._el.guasti.conteggio.textContent === "1 dispositivo",
        scheda._el.guasti.conteggio.textContent);

      const figli = scheda._el.card.figli;
      const contiene = (nodo, cercato) => nodo === cercato || nodo.figli.some((f) => contiene(f, cercato));
      const posto = figli.indexOf(sezione);
      verifica("guasti: sotto i programmi, sopra le zone",
        posto > 0 && contiene(figli[posto - 1], scheda._el.messaggio)
          && [...scheda._el.zone.values()].every((z) => contiene(figli[posto + 1], z.tessera)),
        posto);

      // Il segnale cambia ma resta acceso: e' un cambio di attributi, e la
      // riga deve seguirlo.
      cambiaStato(casa, `${B}batteria_sirena_bus_1`, "on", { ...attributiSirena, segnalazioni: ["batteria KO"] });
      pubblica();
      verifica("guasti: il testo segue le segnalazioni anche a stato invariato",
        righe(scheda)[0] && righe(scheda)[0].testo === "Batteria KO", JSON.stringify(righe(scheda)));

      // La batteria nuova: prima le spie generali (ogni ~15 s), poi il giro
      // dei dispositivi. La sezione deve sparire.
      cambiaStato(casa, `${B}guasto_generale`, "off");
      cambiaStato(casa, `${B}batteria_bassa_generale`, "off");
      pubblica();
      verifica("guasti: con le generali spente resta la riga del dispositivo",
        sezione.hidden === false && righe(scheda).length === 1 && righe(scheda)[0].nome === "Sirena bus 1");
      cambiaStato(casa, `${B}batteria_sirena_bus_1`, "off", { ...attributiSirena, segnalazioni: [] });
      cambiaStato(casa, `${B}guasto_sirena_bus_1`, "off", { ...attributiSirena, segnalazioni: [] });
      pubblica();
      verifica("guasti: batteria cambiata, la sezione sparisce",
        sezione.hidden === true && righe(scheda).length === 0);
    }

    {
      // Va via la corrente con la sirena gia' scarica: la rete generale si
      // accende entro 15 s, la rete della centrale solo quando il gateway la
      // rilegge (o mai, se la centrale a quel comando non risponde). La sirena
      // spiega la batteria, non la corrente.
      const stati = statiVeri();
      stati[`${B}mancanza_rete_generale`] = ["on", { device_class: "problem" }];
      const { scheda, casa, pubblica } = prepara({ guasti: { mappa: mappaGuasti, stati } });
      verifica("guasti: sirena scarica e rete generale, la mancanza rete non si nasconde",
        JSON.stringify(righe(scheda)) === JSON.stringify([
          { nome: "Sirena bus 1", testo: "Batteria bassa", icona: "mdi:battery-alert-variant-outline" },
          { nome: "Segnalazione generale", testo: "Mancanza rete", icona: "mdi:power-plug-off-outline" },
        ]), JSON.stringify(righe(scheda)));
      verifica("guasti: il conteggio resta dei dispositivi",
        scheda._el.guasti.conteggio.textContent === "1 dispositivo");

      // Il gateway rilegge la centrale: la rete la spiega lei.
      cambiaStato(casa, `${B}mancanza_rete_centrale`, "on",
        { dispositivo: "Centrale", segnalazioni: ["mancanza rete"] });
      pubblica();
      verifica("guasti: la centrale spiega la rete, la riga generale se ne va",
        JSON.stringify(righe(scheda).map((r) => r.nome)) === JSON.stringify(["Centrale", "Sirena bus 1"]),
        JSON.stringify(righe(scheda)));

      // Le righe non cambiano se cambia solo una zona: niente DOM rifatto.
      const prima = scheda._el.guasti.elenco.figli[0];
      casa.stati["binary_sensor.porta"] = stato("binary_sensor.porta", "on", { device_class: "door" });
      pubblica();
      verifica("guasti: una zona che cambia non rifa' le righe",
        scheda._el.guasti.elenco.figli[0] === prima);
    }

    {
      // Il modulo porta la mancanza rete sul suo guasto, con il testo.
      const stati = statiVeri();
      stati[`${B}batteria_sirena_bus_1`] = ["off", { ...attributiSirena, segnalazioni: [] }];
      stati[`${B}batteria_bassa_generale`] = ["off", { device_class: "problem" }];
      stati[`${B}mancanza_rete_generale`] = ["on", { device_class: "problem" }];
      stati[`${B}guasto_modulo_di_ingresso_2`] = ["on",
        tranquillo("Modulo di ingresso 2", "modulo", 2, { segnalazioni: ["mancanza rete"], alimentato: true })];
      const { scheda } = prepara({ guasti: { mappa: mappaGuasti, stati } });
      verifica("guasti: la rete spiegata dal testo del modulo non si ripete",
        JSON.stringify(righe(scheda)) === JSON.stringify([
          { nome: "Modulo di ingresso 2", testo: "Mancanza rete", icona: "mdi:alert-circle-outline" },
        ]), JSON.stringify(righe(scheda)));
    }

    {
      // Le generali accese prima che il gateway rilegga i dispositivi.
      const stati = statiVeri();
      stati[`${B}batteria_sirena_bus_1`] = ["off", { ...attributiSirena, segnalazioni: [] }];
      stati[`${B}guasto_sirena_bus_1`] = ["off", { ...attributiSirena, segnalazioni: [] }];
      const { scheda, casa, pubblica } = prepara({ guasti: { mappa: mappaGuasti, stati } });
      verifica("guasti: nessun dispositivo, parlano le generali (senza il guasto doppione)",
        JSON.stringify(righe(scheda)) === JSON.stringify([
          { nome: "Segnalazione generale", testo: "Batteria bassa", icona: "mdi:battery-alert-variant-outline" },
        ]), JSON.stringify(righe(scheda)));
      verifica("guasti: la riga generale non conta come dispositivo",
        scheda._el.guasti.conteggio.textContent === "");

      cambiaStato(casa, `${B}batteria_bassa_generale`, "off");
      pubblica();
      // Dalla 0.8.86 il gateway chiama questa spia «Guasto alimentazione».
      verifica("guasti: il solo guasto generale si dice da solo, col nome del gateway",
        JSON.stringify(righe(scheda)) === JSON.stringify([
          { nome: "Segnalazione generale", testo: "Guasto alimentazione", icona: "mdi:alert-circle-outline" },
        ]), JSON.stringify(righe(scheda)));

      cambiaStato(casa, `${B}mancanza_rete_generale`, "on");
      cambiaStato(casa, `${B}batteria_bassa_generale`, "on");
      pubblica();
      verifica("guasti: rete e batteria insieme, icona della rete",
        righe(scheda).length === 1 && righe(scheda)[0].testo === "Mancanza rete, batteria bassa"
          && righe(scheda)[0].icona === "mdi:power-plug-off-outline", JSON.stringify(righe(scheda)));

      for (const id of Object.keys(stati)) cambiaStato(casa, id, "unavailable");
      pubblica();
      verifica("guasti: gateway non disponibile, nessuna riga inventata",
        scheda._el.guasti.sezione.hidden === true);
    }

    {
      // Due segnali accesi sulla stessa sirena, con le stesse segnalazioni
      // ripetute su tutte e due le entita' (gli attributi sono del dispositivo).
      const stati = statiVeri();
      const doppio = { ...attributiSirena, segnalazioni: ["batteria bassa", "guasto lampada"] };
      stati[`${B}batteria_sirena_bus_1`] = ["on", doppio];
      stati[`${B}guasto_sirena_bus_1`] = ["on", doppio];
      stati[`${B}guasto_modulo_di_ingresso_3`] = ["on", { segnalazioni: [] }];
      const { scheda } = prepara({ guasti: { mappa: mappaGuasti, stati } });
      verifica("guasti: segnalazioni unite senza doppioni, nome di riserva dalla mappa",
        JSON.stringify(righe(scheda)) === JSON.stringify([
          { nome: "Sirena bus 1", testo: "Batteria bassa, guasto lampada", icona: "mdi:battery-alert-variant-outline" },
          { nome: "Modulo di ingresso 3", testo: "Guasto", icona: "mdi:alert-circle-outline" },
        ]), JSON.stringify(righe(scheda)));
      verifica("guasti: due dispositivi nel conteggio",
        scheda._el.guasti.conteggio.textContent === "2 dispositivi");
    }

    {
      // Il dispositivo sparisce dall'impianto: il gateway ritira le entita' e
      // l'integrazione lo toglie dalla mappa.
      const { scheda, casa, pubblica } = prepara({ guasti: { mappa: mappaGuasti, stati: statiVeri() } });
      guastiNellaMappa = {
        ...mappaGuasti,
        dispositivi: mappaGuasti.dispositivi.filter((d) => d.chiave !== "sirena_bus_1"),
      };
      delete casa.stati[`${B}batteria_sirena_bus_1`];
      delete casa.stati[`${B}guasto_sirena_bus_1`];
      cambiaStato(casa, `${B}guasto_generale`, "off");
      cambiaStato(casa, `${B}batteria_bassa_generale`, "off");
      casa.stati[MAPPA] = statoMappa();
      pubblica();
      verifica("guasti: dispositivo ritirato, la sua riga sparisce",
        scheda._el.guasti.sezione.hidden === true);
    }

    {
      const { scheda } = prepara({});
      verifica("guasti: gateway senza guasti, sezione nascosta e nessun errore",
        scheda._el.guasti.sezione.hidden === true && scheda._el.guasti.elenco.figli.length === 0);
      verifica("guasti: funzione pura, mappa senza guasti",
        contesto.righeGuasti({}, {}).length === 0
          && contesto.righeGuasti({ guasti: { dispositivi: "rotto", generali: null } }, {}).length === 0);
    }
  }
}

prove()
  .then(() => {
    const falliti = esiti.filter((e) => !e.ok);
    const larghezza = Math.max(...esiti.map((e) => e.nome.length));
    for (const e of esiti) {
      console.log(`${e.ok ? "ok  " : "FALLITO"} ${e.nome.padEnd(larghezza)}${e.ok ? "" : `   ${e.dettaglio}`}`);
    }
    console.log("");
    if (falliti.length) {
      console.log(`SCHEDA: ${falliti.length} controlli falliti su ${esiti.length}`);
      process.exit(1);
    }
    console.log(`SCHEDA: TUTTI I CONTROLLI SUPERATI (${esiti.length})`);
  })
  .catch((errore) => {
    console.error("Errore durante le prove:", errore);
    process.exit(1);
  });
