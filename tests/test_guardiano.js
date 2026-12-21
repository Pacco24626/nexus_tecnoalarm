/**
 * Collaudo del guardiano del preallarme.
 *
 * Il banco della scheda (test_scheda_allarme.js) tiene il guardiano SPENTO,
 * perche' li' si prova la card. Qui si prova l'opposto: il pezzo che vive
 * fuori dalla scheda, gira su ogni pagina e deve far comparire il tastierino
 * quando qualcuno entra.
 *
 * Il DOM finto imita solo cio' che il guardiano usa davvero:
 * `document.querySelector("home-assistant").hass`, `createElement` di un
 * elemento registrato, `document.body.appendChild`, `remove()` e gli eventi
 * sull'elemento. Dove il browser vero fa di piu', il banco non lo imita: e'
 * un banco di logica, non di rendering.
 *
 *   node tests/test_guardiano.js
 */

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

// ---------------------------------------------------------------------------
// DOM finto
// ---------------------------------------------------------------------------
class NodoFinto {
  constructor(tag = "#radice") {
    this.tagName = String(tag).toUpperCase();
    this.figli = [];
    this.attributi = {};
    this.ascoltatori = {};
    this.dataset = {};
    this._testo = "";
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this._padre = null;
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
  appendChild(figlio) {
    this.figli.push(figlio);
    if (figlio && typeof figlio === "object") figlio._padre = this;
    return figlio;
  }
  removeChild(figlio) {
    this.figli = this.figli.filter((f) => f !== figlio);
    if (figlio) figlio._padre = null;
    return figlio;
  }
  remove() { if (this._padre) this._padre.removeChild(this); }
  replaceChildren(...figli) {
    this.figli = [];
    this._testo = "";
    figli.forEach((f) => this.appendChild(f));
  }
  addEventListener(tipo, funzione) { (this.ascoltatori[tipo] = this.ascoltatori[tipo] || []).push(funzione); }
  dispatchEvent(evento) {
    (this.ascoltatori[evento && evento.type] || []).forEach((f) => f(evento));
    return true;
  }
  click() { (this.ascoltatori.click || []).forEach((f) => f({})); }
  set textContent(valore) { this._testo = String(valore); this.figli = []; }
  get textContent() { return this._testo + this.figli.map((f) => f.textContent).join(""); }
  set innerHTML(_valore) { this.figli = []; this._testo = ""; }
  querySelector(selettore) { return this.querySelectorAll(selettore)[0] || null; }
  querySelectorAll(selettore) {
    const trovati = [];
    const corrisponde = (nodo) => {
      if (selettore === "button") return nodo.tagName === "BUTTON";
      if (selettore.startsWith(".")) return nodo.classList.contains(selettore.slice(1));
      return nodo.tagName === selettore.toUpperCase();
    };
    const visita = (nodo) => (nodo.figli || []).forEach((f) => {
      if (corrisponde(f)) trovati.push(f);
      visita(f);
    });
    visita(this);
    return trovati;
  }
  tutti() {
    const elenco = [];
    const visita = (nodo) => { elenco.push(nodo); (nodo.figli || []).forEach(visita); };
    visita(this);
    return elenco;
  }
}

// ---------------------------------------------------------------------------
// Orologio finto
// ---------------------------------------------------------------------------
let adesso = 0;
let prossimoId = 0;
const timer = [];
function impostaTimer(funzione, ms) {
  timer.push({ id: ++prossimoId, quando: adesso + (ms || 0), funzione });
  return prossimoId;
}
function cancellaTimer(id) {
  const i = timer.findIndex((t) => t.id === id);
  if (i >= 0) timer.splice(i, 1);
}
/** setInterval: un timer che a ogni scatto si rimette in coda. */
function impostaIntervallo(funzione, ms) {
  const voce = { id: ++prossimoId, quando: adesso + ms, funzione: null };
  voce.funzione = () => { voce.quando = adesso + ms; timer.push(voce); funzione(); };
  timer.push(voce);
  return voce.id;
}

// ---------------------------------------------------------------------------
// Audio finto: il suonatore comune crea un solo elemento e lo riusa
// ---------------------------------------------------------------------------
const audio = { istanze: [], suoni: [], modo: "ok", gesto: false };
class AudioFinto {
  constructor() {
    this.loop = false;
    this.currentTime = 0;
    this.paused = true;
    this.error = null;
    this.preload = "";
    this._src = "";
    this.ascoltatori = {};
    audio.istanze.push(this);
  }
  get src() { return this._src; }
  set src(valore) { this._src = valore; this.error = null; this.paused = true; }
  addEventListener(tipo, f) { (this.ascoltatori[tipo] = this.ascoltatori[tipo] || []).push(f); }
  removeAttribute(nome) { if (nome === "src") this._src = ""; }
  load() {}
  play() {
    audio.suoni.push({ url: this._src, loop: this.loop });
    if (audio.modo === "ok") { this.paused = false; return Promise.resolve(); }
    // "bloccatoRotto": audio bloccato salvo dentro un tocco, e li' il file non si legge (come il
    // browser: il permesso si guarda prima, poi l'errore della sorgente e NotSupportedError).
    if (audio.modo === "bloccatoRotto" && audio.gesto) {
      this.paused = false;
      this.error = { code: 4 };
      (this.ascoltatori.error || []).forEach((f) => f({ type: "error" }));
      const rotto = new Error("sorgente non leggibile");
      rotto.name = "NotSupportedError";
      return Promise.reject(rotto);
    }
    // "nascostaNega": come Safari/WebKit, a pagina nascosta un suono non parte senza un gesto.
    if (audio.modo === "nascostaNega" && !contesto.document.hidden) {
      this.paused = false;
      return Promise.resolve();
    }
    const errore = new Error("non permesso");
    errore.name = "NotAllowedError";
    return Promise.reject(errore);
  }
  pause() { this.paused = true; }
}
/** Il file che sta suonando adesso, o null. */
function suonaOra() {
  const a = audio.istanze[audio.istanze.length - 1];
  return a && !a.paused ? a._src : null;
}
function suonaInLoop() {
  const a = audio.istanze[audio.istanze.length - 1];
  return Boolean(a && !a.paused && a.loop);
}
const ascoltatoriDocumento = {};
async function svuota() { for (let i = 0; i < 30; i++) await Promise.resolve(); }
async function avanza(ms) {
  const fine = adesso + ms;
  for (let giri = 0; giri < 500; giri++) {
    timer.sort((a, b) => a.quando - b.quando);
    if (!timer[0] || timer[0].quando > fine) break;
    const primo = timer.shift();
    adesso = primo.quando;
    primo.funzione();
    await svuota();
  }
  adesso = fine;
  await svuota();
}

// ---------------------------------------------------------------------------
// Il frontend finto: <home-assistant> con il suo hass, e il corpo pagina
// ---------------------------------------------------------------------------
const MAPPA = "sensor.tecnoalarm_mappa_allarme";
const TOTALE = { numero: 1, entity_id: "alarm_control_panel.totale", nome: "Totale" };
const NOTTE = { numero: 2, entity_id: "alarm_control_panel.notte", nome: "Notte" };
const ID_DISPOSITIVO = "0102030405060708";
const SUONO_INGRESSO = "/nexus_tecnoalarm_local/suoni/nexus_tempo_ingresso.wav";
const SUONO_ALLARME = "/nexus_tecnoalarm_local/suoni/nexus_allarme.wav";

const radiceHA = { hass: null };
const corpo = new NodoFinto("body");
const registrati = {};
const magazzino = new Map();
let sottoscrizioni = [];
let fallisciSottoscrizione = false;

const contesto = {
  console: { info() {}, error: console.error, warn: console.warn, log: console.log },
  setTimeout: impostaTimer,
  clearTimeout: cancellaTimer,
  setInterval: impostaIntervallo,
  clearInterval: cancellaTimer,
  Audio: AudioFinto,
  // L'ora del suonatore (riprese e scadenze) segue l'orologio finto.
  Date: class extends Date { static now() { return 1800000000000 + adesso; } },
  HTMLElement: class {
    constructor() { this.ascoltatori = {}; this.figli = []; this._padre = null; }
    attachShadow() { return new NodoFinto("#shadow"); }
    appendChild(figlio) { this.figli.push(figlio); return figlio; }
    removeChild(figlio) { this.figli = this.figli.filter((f) => f !== figlio); return figlio; }
    remove() { if (this._padre) this._padre.removeChild(this); }
    addEventListener(tipo, f) { (this.ascoltatori[tipo] = this.ascoltatori[tipo] || []).push(f); }
    dispatchEvent(evento) {
      (this.ascoltatori[evento && evento.type] || []).forEach((f) => f(evento));
      return true;
    }
  },
  customElements: {
    get: (nome) => registrati[nome],
    define: (nome, classe) => { registrati[nome] = classe; },
  },
  CustomEvent: class { constructor(tipo, init) { this.type = tipo; this.detail = init && init.detail; } },
  localStorage: {
    getItem: (k) => (magazzino.has(k) ? magazzino.get(k) : null),
    setItem: (k, v) => { magazzino.set(k, String(v)); },
    removeItem: (k) => { magazzino.delete(k); },
  },
  crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = i + 1; return a; } },
};
contesto.document = {
  body: corpo,
  hidden: false,
  addEventListener: (tipo, f) => { (ascoltatoriDocumento[tipo] = ascoltatoriDocumento[tipo] || []).push(f); },
  removeEventListener: (tipo, f) => {
    ascoltatoriDocumento[tipo] = (ascoltatoriDocumento[tipo] || []).filter((g) => g !== f);
  },
  // Il guardiano crea l'elemento per nome: qui si istanzia la classe vera,
  // come fa il browser con un elemento personalizzato gia' definito.
  createElement: (tag) => (registrati[tag] ? new registrati[tag]() : new NodoFinto(tag)),
  querySelector: (selettore) => (selettore === "home-assistant" ? radiceHA : null),
};
contesto.window = contesto;
vm.createContext(contesto);

const WWW = path.join(__dirname, "..", "custom_components", "nexus_tecnoalarm", "www");
const SORGENTE = path.join(WWW, "nexus-tecnoalarm-allarme.js");
const SORGENTE_GUARDIANO = path.join(WWW, "nexus-tecnoalarm-guardiano.js");

// ---------------------------------------------------------------------------
// Stato della casa
// ---------------------------------------------------------------------------
let orologioStati = 0;
function stato(entity_id, valore, attributi = {}) {
  return { entity_id, state: valore, attributes: attributi, last_updated: `t${++orologioStati}` };
}

// Pannelli di Home Assistant, col component_name con cui li registra il core (le plance sono
// «lovelace», la Panoramica «home» coi suoi riepiloghi, gli add-on con ingress «app»).
const PANNELLI_FINTI = Object.fromEntries([
  ["lovelace", "lovelace"], ["configurazione-casa", "lovelace"], ["home", "home"],
  ["light", "light"], ["security", "security"], ["climate", "climate"],
  ["maintenance", "maintenance"], ["config", "config"], ["developer-tools", "developer-tools"],
  ["hassio", "hassio"], ["profile", "profile"], ["core_configurator", "app"],
  ["map", "lovelace"], // la Mappa e' una plancia (strategia «map»)
  ["pannello-personalizzato", "custom"],
].map(([url, nome]) => [url, { component_name: nome, url_path: url }]));

function casaFinta({ totale = "armed_away", notte = "disarmed", tastierino = true,
                    dispositivi = [ID_DISPOSITIVO], ingresso = true } = {}) {
  const stati = {
    [MAPPA]: stato(MAPPA, "5", {
      ruolo: "mappa_allarme",
      dispositivo_trovato: true,
      programmi: [TOTALE, NOTTE].map((p) => ({ ...p, zone_aperte: null })),
      zone: [{ numero: 1, entity_id: "binary_sensor.porta", nome: "Porta", area: null, piano: null }],
      telecomandi: [],
      allarme_generale: "binary_sensor.allarme",
      ingresso_distinto: ingresso,
      tastierino_preallarme: tastierino,
      dispositivi_preallarme: dispositivi,
      suono_ingresso: SUONO_INGRESSO,
      suono_allarme: SUONO_ALLARME,
      rifiuti: {},
    }),
    [TOTALE.entity_id]: stato(TOTALE.entity_id, totale),
    [NOTTE.entity_id]: stato(NOTTE.entity_id, notte),
    "binary_sensor.porta": stato("binary_sensor.porta", "off", { device_class: "door" }),
    "binary_sensor.allarme": stato("binary_sensor.allarme", "off"),
  };
  return {
    states: stati,
    panelUrl: "lovelace",
    panels: PANNELLI_FINTI,
    config: { state: "RUNNING" },
    formatEntityState: (s) => s.state,
    callService: async () => undefined,
    connection: {
      subscribeEvents: async (richiamo, tipo) => {
        if (fallisciSottoscrizione) throw new Error("niente connessione");
        const voce = { richiamo, tipo, viva: true };
        sottoscrizioni.push(voce);
        return () => { voce.viva = false; };
      },
    },
  };
}

/** Come il websocket di Home Assistant: un cambio di stato e una notifica. */
async function cambia(entita, valore) {
  const vecchio = radiceHA.hass.states[entita];
  radiceHA.hass = {
    ...radiceHA.hass,
    states: { ...radiceHA.hass.states, [entita]: stato(entita, valore, vecchio.attributes) },
  };
  for (const s of sottoscrizioni) {
    if (s.viva) s.richiamo({ event_type: "state_changed", data: { entity_id: entita } });
  }
  await svuota();
}

async function cambiaMappa(attributi) {
  const vecchio = radiceHA.hass.states[MAPPA];
  radiceHA.hass = {
    ...radiceHA.hass,
    states: {
      ...radiceHA.hass.states,
      [MAPPA]: stato(MAPPA, vecchio.state, { ...vecchio.attributes, ...attributi }),
    },
  };
  for (const s of sottoscrizioni) {
    if (s.viva) s.richiamo({ event_type: "state_changed", data: { entity_id: MAPPA } });
  }
  await svuota();
}

// ---------------------------------------------------------------------------
// Verifiche
// ---------------------------------------------------------------------------
let fatte = 0;
const guai = [];
function verifica(descrizione, condizione, dettaglio) {
  fatte += 1;
  if (condizione) return;
  guai.push(`${descrizione}${dettaglio ? ` -> ${dettaglio}` : ""}`);
}

/** Le schede «solo dialogo» montate in pagina dal guardiano. */
function montate() {
  return corpo.figli.filter((f) => f && f._el !== undefined);
}
function dialogoDi(carta) {
  return carta && carta._el && carta._el.dialogo;
}
function tastierinoAperto() {
  const carte = montate();
  if (carte.length !== 1) return null;
  const d = dialogoDi(carte[0]);
  return d && d.velo.hidden === false ? d : null;
}

function reset({ totale = "armed_away", notte = "disarmed", tastierino = true,
                dispositivi = [ID_DISPOSITIVO], identita = true, ingresso = true } = {}) {
  timer.length = 0;
  sottoscrizioni = [];
  corpo.figli = [];
  magazzino.clear();
  audio.istanze = [];
  audio.suoni = [];
  audio.modo = "ok";
  Object.keys(ascoltatoriDocumento).forEach((k) => { delete ascoltatoriDocumento[k]; });
  if (identita) {
    magazzino.set("nexus_tecnoalarm_dispositivo",
      JSON.stringify({ id: ID_DISPOSITIVO, nome: "Tablet ingresso" }));
  }
  radiceHA.hass = casaFinta({ totale, notte, tastierino, dispositivi, ingresso });
  // Il guardiano si avvia una volta per pagina: fra una prova e l'altra si
  // riparte da zero, come un ricarico. La bandiera va azzerata DENTRO il
  // contesto: da fuori il proxy della vm non la cancella. Col ricarico sparisce
  // anche il suonatore comune.
  vm.runInContext("window.__nexusTecnoalarmGuardiano = false; delete window.__nexusSuonatore;", contesto);
}

/** Un ricarico di pagina: guardiano azzerato e riavviato. */
function riavvia() {
  vm.runInContext("window.__nexusTecnoalarmGuardiano = false; delete window.__nexusSuonatore; window.__avviaGuardiano();", contesto);
}

/** Un cambio di stato che il frontend ha gia' in hass ma il cui evento non e' arrivato. */
function cambiaSenzaEvento(entita, valore) {
  const vecchio = radiceHA.hass.states[entita];
  radiceHA.hass = {
    ...radiceHA.hass,
    states: { ...radiceHA.hass.states, [entita]: stato(entita, valore, vecchio.attributes) },
  };
}

/** Un nuovo avvio pulito, con l'ingresso o l'allarme gia' come chiesto. */
async function nuovaPagina(opzioni) {
  reset(opzioni);
  riavvia();
  await svuota();
}

// ---------------------------------------------------------------------------
// Avvio: il modulo si carica una volta sola, come la risorsa Lovelace
// ---------------------------------------------------------------------------
/**
 * Carica un file nel contesto come farebbe il browser.
 *
 * Nel browser i due file sono moduli, e ognuno ha il suo scope: possono
 * dichiarare le stesse costanti senza accorgersene. Nella vm sarebbero due
 * script nello stesso globale, e `CHIAVE_DISPOSITIVO` dichiarata due volte e'
 * un errore di sintassi. Avvolgerli restituisce la separazione vera.
 */
function caricaFile(percorso, esponi) {
  const sorgente = fs.readFileSync(percorso, "utf8");
  vm.runInContext("(function(){\n" + sorgente + "\n" + (esponi || "") + "\n})();",
    contesto, { filename: percorso });
}

reset();
// Prima la scheda, con la bandiera alzata: cosi' non prova a tirarsi dietro il
// guardiano con un import dinamico, che dentro la vm non esiste.
vm.runInContext("window.__nexusTecnoalarmGuardiano = true;", contesto);
caricaFile(SORGENTE);
const Scheda = registrati["nexus-tecnoalarm-allarme"];

// Poi il guardiano, che e' quello che si prova qui. Si avvia da solo in fondo
// al file, come fa nel browser. Trovando la scheda gia' registrata non prova
// nemmeno a caricarla: e' la stessa strada di una pagina con una plancia.
vm.runInContext("window.__nexusTecnoalarmGuardiano = false;", contesto);
caricaFile(SORGENTE_GUARDIANO,
  "window.__avviaGuardiano = avviaGuardiano; window.__indirizzoScheda = indirizzoScheda;");

async function prove() {
  // --- il modulo si registra e avvia il guardiano --------------------------
  verifica("la scheda si registra", Boolean(Scheda));
  await svuota();
  verifica("il guardiano si segna come avviato",
    contesto.__nexusTecnoalarmGuardiano === true);
  verifica("il guardiano si iscrive a state_changed",
    sottoscrizioni.length === 1 && sottoscrizioni[0].tipo === "state_changed",
    JSON.stringify(sottoscrizioni.map((s) => s.tipo)));
  verifica("a impianto inserito non monta niente", montate().length === 0);

  // --- il caso che conta: preallarme su un dispositivo abilitato -----------
  await cambia(TOTALE.entity_id, "pending");
  const d = tastierinoAperto();
  verifica("in preallarme compare il tastierino", Boolean(d),
    `montate=${montate().length}`);
  if (d) {
    verifica("il titolo e' quello del disinserimento",
      d.titolo.textContent === "Disinserimento", d.titolo.textContent);
    verifica("il dialogo e' a schermo pieno", d.velo.classList.contains("pieno"));
    // Sopra una pagina qualunque il velo deve passare davanti alla barra
    // laterale e all'intestazione di Home Assistant, che vincono su z-index 3.
    verifica("il velo sta sopra l'interfaccia", d.velo.classList.contains("sopra"),
      d.velo.className);
    const carta = montate()[0];
    verifica("i tasti ci sono", Boolean(carta._el.tasti && carta._el.tasti.length >= 10),
      String(carta._el.tasti && carta._el.tasti.length));
    verifica("c'e' il disinserimento del programma da cui si entra",
      carta._el.disinserimenti.textContent.includes("Disinserisci Totale"),
      carta._el.disinserimenti.textContent);
  }

  // --- si digita e si disinserisce da li' ---------------------------------
  if (d) {
    const carta = montate()[0];
    const chiamate = [];
    radiceHA.hass.callService = async (dominio, servizio, dati) => { chiamate.push({ dominio, servizio, dati }); };
    carta.hass = radiceHA.hass;
    "1234".split("").forEach((c) => carta._premi(c));
    verifica("il codice si accumula", carta._codice === "1234", carta._codice);
    const bottone = carta._el.disinserimenti.querySelectorAll("button")[0];
    verifica("il pulsante e' attivo col codice digitato", bottone && bottone.disabled === false);
    if (bottone) bottone.click();
    await svuota();
    verifica("parte il disinserimento",
      chiamate.some((c) => c.servizio === "alarm_disarm" || c.servizio === "send_key" || c.dominio === "nexus_tecnoalarm"),
      JSON.stringify(chiamate));
  }

  // --- fine dell'ingresso: il tastierino se ne va -------------------------
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("a programma disinserito la scheda viene smontata", montate().length === 0,
    `montate=${montate().length}`);

  // --- chiuso a mano: non si ripresenta addosso nello stesso episodio -----
  reset();
  riavvia();
  await svuota();
  await cambia(TOTALE.entity_id, "pending");
  verifica("riapre al nuovo ingresso", Boolean(tastierinoAperto()));
  const cartaChiusa = montate()[0];
  if (cartaChiusa) cartaChiusa._chiudiDialogo();
  verifica("chiudendo a mano la scheda si smonta", montate().length === 0);
  await cambia("binary_sensor.porta", "on");
  verifica("non si ripresenta nello stesso ingresso", montate().length === 0);
  await cambia(TOTALE.entity_id, "disarmed");
  await cambia(TOTALE.entity_id, "pending");
  verifica("al prossimo ingresso torna", Boolean(tastierinoAperto()));

  // --- allarme scattato: resta aperto -------------------------------------
  reset();
  riavvia();
  await svuota();
  await cambia(TOTALE.entity_id, "pending");
  await cambia(TOTALE.entity_id, "triggered");
  verifica("con l'allarme scattato il tastierino resta", Boolean(tastierinoAperto()));

  // --- un programma diverso da quello inserito ----------------------------
  reset({ totale: "disarmed" });
  riavvia();
  await svuota();
  await cambia(NOTTE.entity_id, "pending");
  verifica("vale per qualunque programma", Boolean(tastierinoAperto()));

  // --- l'indirizzo della scheda si ricava da quello del guardiano ---------
  {
    // Deve portarsi dietro la stessa versione: a parita' di URL con la risorsa
    // Lovelace il browser esegue il modulo una volta sola. Con una versione
    // diversa lo eseguirebbe due volte, e la seconda registrazione cadrebbe.
    const prima = contesto.document.querySelector;
    contesto.document.querySelector = (sel) =>
      String(sel).includes("nexus-tecnoalarm-guardiano.js")
        ? { src: "https://casa/nexus_tecnoalarm_local/nexus-tecnoalarm-guardiano.js?v=9.9.9" }
        : prima(sel);
    const conTag = contesto.__indirizzoScheda();
    contesto.document.querySelector = prima;
    verifica("l'indirizzo della scheda porta la stessa versione del guardiano",
      conTag === "https://casa/nexus_tecnoalarm_local/nexus-tecnoalarm-allarme.js?v=9.9.9",
      conTag);
    verifica("senza tag di script ripiega sul percorso servito dall'integrazione",
      contesto.__indirizzoScheda() === "/nexus_tecnoalarm_local/nexus-tecnoalarm-allarme.js",
      contesto.__indirizzoScheda());
  }

  // --- dentro la scheda normale il velo resta dov'e' ----------------------
  {
    const dentro = new Scheda();
    dentro.setConfig({ entity: MAPPA });
    dentro.hass = radiceHA.hass;
    verifica("CONTROPROVA nella scheda normale il velo non si alza",
      dentro._el.dialogo.velo.classList.contains("sopra") === false,
      dentro._el.dialogo.velo.className);
  }

  // --- controprove: i tre cancelli ----------------------------------------
  reset({ tastierino: false });
  riavvia();
  await svuota();
  await cambia(TOTALE.entity_id, "pending");
  verifica("CONTROPROVA impianto con la funzione spenta: niente", montate().length === 0);

  reset({ dispositivi: [] });
  riavvia();
  await svuota();
  await cambia(TOTALE.entity_id, "pending");
  verifica("CONTROPROVA dispositivo non abilitato: niente", montate().length === 0);

  reset({ identita: false });
  riavvia();
  await svuota();
  await cambia(TOTALE.entity_id, "pending");
  verifica("CONTROPROVA dispositivo senza identita': niente", montate().length === 0);

  // Su un gateway precedente alla V0.8.59 'pending' e' il tempo d'USCITA: il
  // tastierino si aprirebbe a ogni inserimento, in faccia a chi sta uscendo.
  reset({ ingresso: false });
  riavvia();
  await svuota();
  await cambia(TOTALE.entity_id, "pending");
  verifica("CONTROPROVA gateway che non distingue l'ingresso: niente",
    montate().length === 0, `montate=${montate().length}`);

  // --- revoca dalle opzioni mentre la pagina e' aperta --------------------
  reset();
  riavvia();
  await svuota();
  await cambiaMappa({ dispositivi_preallarme: [] });
  await cambia(TOTALE.entity_id, "pending");
  verifica("revocato dalle opzioni: niente, senza ricaricare", montate().length === 0);

  // --- ingresso gia' in corso quando la pagina si sveglia -----------------
  reset({ totale: "pending" });
  riavvia();
  await svuota();
  verifica("ingresso gia' in corso all'avvio: compare subito", Boolean(tastierinoAperto()),
    `montate=${montate().length}`);

  // --- frontend non ancora pronto -----------------------------------------
  reset();
  const salvato = radiceHA.hass;
  radiceHA.hass = null;
  riavvia();
  await svuota();
  verifica("senza hass non lancia e riprova", sottoscrizioni.length === 0);
  radiceHA.hass = salvato;
  await avanza(2100);
  verifica("appena il frontend c'e', si aggancia", sottoscrizioni.length === 1,
    `sottoscrizioni=${sottoscrizioni.length}`);
  await cambia(TOTALE.entity_id, "pending");
  verifica("e poi funziona", Boolean(tastierinoAperto()));

  // --- la sottoscrizione fallisce -----------------------------------------
  reset();
  fallisciSottoscrizione = true;
  riavvia();
  await svuota();
  fallisciSottoscrizione = false;
  await avanza(2100);
  verifica("sottoscrizione fallita: riprova e riesce", sottoscrizioni.length === 1,
    `sottoscrizioni=${sottoscrizioni.length}`);

  await proveSuoneria();
}

// ---------------------------------------------------------------------------
// Suoneria in pagina (dalla 2.12.0)
// ---------------------------------------------------------------------------
async function proveSuoneria() {
  // --- a riposo non si crea niente -----------------------------------------
  await nuovaPagina();
  await avanza(3000);
  verifica("SUONO a impianto inserito e fermo: nessun audio creato", audio.istanze.length === 0,
    `istanze=${audio.istanze.length}`);
  verifica("SUONO a impianto inserito e fermo: il suonatore comune non nasce nemmeno",
    contesto.__nexusSuonatore === undefined);

  // --- tempo di ingresso, poi disinserito ----------------------------------
  await cambia(TOTALE.entity_id, "pending");
  verifica("SUONO tempo di ingresso: parte il suo suono", suonaOra() === SUONO_INGRESSO, suonaOra());
  verifica("SUONO tempo di ingresso: a ripetizione", suonaInLoop());
  const cartaIngresso = montate()[0];
  if (cartaIngresso) cartaIngresso._chiudiDialogo();
  await avanza(3000);
  verifica("SUONO chiuso il tastierino a mano: continua", suonaOra() === SUONO_INGRESSO, suonaOra());
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("SUONO disinserito: silenzio", suonaOra() === null, suonaOra());
  await avanza(5000);
  verifica("SUONO e resta in silenzio", suonaOra() === null, suonaOra());

  // --- ingresso, allarme, buco del collegamento, fine ciclo, disinserito -----
  // Il suono SEGUE LO STATO (scelta del 20/12/2026): finisce al disinserimento e a fine ciclo.
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "pending");
  await cambia(TOTALE.entity_id, "triggered");
  verifica("SUONO allarme: il suono d'allarme prende il posto dell'ingresso",
    suonaOra() === SUONO_ALLARME, suonaOra());
  verifica("SUONO allarme: a ripetizione", suonaInLoop());
  await cambia(TOTALE.entity_id, "unavailable");
  await avanza(2000);
  verifica("SUONO allarme: un buco del collegamento non lo ferma", suonaOra() === SUONO_ALLARME, suonaOra());
  await cambia(TOTALE.entity_id, "unknown");
  await avanza(2000);
  verifica("SUONO allarme: nemmeno uno stato sconosciuto", suonaOra() === SUONO_ALLARME, suonaOra());
  await cambia(TOTALE.entity_id, "triggered");
  await cambia(TOTALE.entity_id, "armed_away");
  verifica("SUONO allarme: a fine ciclo la centrale torna inserita e il suono finisce",
    suonaOra() === null, suonaOra());
  await avanza(5000);
  verifica("SUONO e resta in silenzio", suonaOra() === null, suonaOra());
  await cambia(TOTALE.entity_id, "triggered");
  verifica("SUONO allarme di nuovo: risuona", suonaOra() === SUONO_ALLARME, suonaOra());
  await cambia(TOTALE.entity_id, "pending");
  verifica("SUONO dall'allarme di nuovo in ingresso: suona l'ingresso", suonaOra() === SUONO_INGRESSO, suonaOra());
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("SUONO disinserito: silenzio", suonaOra() === null, suonaOra());

  // --- ingresso che finisce col programma di nuovo inserito -----------------
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "pending");
  await cambia(TOTALE.entity_id, "armed_away");
  verifica("SUONO ingresso finito col programma di nuovo inserito: silenzio", suonaOra() === null, suonaOra());
  await cambia(TOTALE.entity_id, "pending");
  await cambia(TOTALE.entity_id, "unavailable");
  await avanza(2000);
  verifica("SUONO ingresso: un buco del collegamento non lo ferma", suonaOra() === SUONO_INGRESSO, suonaOra());
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("SUONO e smette al disinserimento", suonaOra() === null, suonaOra());

  // --- entita' del programma sparita per un momento (integrazione che si ricarica) --
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  {
    const tolta = radiceHA.hass.states[TOTALE.entity_id];
    const senza = { ...radiceHA.hass.states };
    delete senza[TOTALE.entity_id];
    radiceHA.hass = { ...radiceHA.hass, states: senza };
    await avanza(3000);
    verifica("SUONO entita' del programma assente per un momento: continua", suonaOra() === SUONO_ALLARME, suonaOra());
    radiceHA.hass = { ...radiceHA.hass, states: { ...radiceHA.hass.states, [TOTALE.entity_id]: tolta } };
    await cambia(TOTALE.entity_id, "disarmed");
    verifica("SUONO tornata e disinserita: silenzio", suonaOra() === null, suonaOra());
  }

  // --- pagina congelata dallo standby: disinserito e reinserito senza vederlo --
  // Al risveglio il frontend porta solo lo stato di adesso, senza gli eventi persi.
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  cambiaSenzaEvento(TOTALE.entity_id, "armed_away");
  await avanza(1100);
  verifica("SUONO risveglio con la centrale reinserita: silenzio, niente allarme infinito",
    suonaOra() === null, suonaOra());
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "pending");
  cambiaSenzaEvento(TOTALE.entity_id, "armed_away");
  await avanza(1100);
  verifica("SUONO risveglio dopo un ingresso finito: silenzio", suonaOra() === null, suonaOra());

  // --- iPad in standby davvero: pagina nascosta e congelata, al risveglio gli stati di prima --
  const visibilita = (nascosta) => {
    contesto.document.hidden = nascosta;
    (ascoltatoriDocumento.visibilitychange || []).slice().forEach((f) => f({ type: "visibilitychange" }));
  };
  // iOS congela la pagina: nessun timer per `ms`; al risveglio quelli scaduti scattano subito.
  const congela = (ms) => {
    adesso += ms;
    for (const t of timer) if (t.quando < adesso) t.quando = adesso;
  };
  const fotografiaNuova = (cambi, extra) => {
    const stati = { ...radiceHA.hass.states };
    for (const [id, v] of Object.entries(cambi)) stati[id] = stato(id, v, stati[id].attributes);
    radiceHA.hass = { ...radiceHA.hass, ...(extra || {}), states: stati };
  };
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  verifica("SUONO BUIO (allarme in corso)", suonaOra() === SUONO_ALLARME, suonaOra());
  visibilita(true);
  verifica("SUONO BUIO pagina nascosta: il suono si lascia", suonaOra() === null, suonaOra());
  congela(7200000); // due ore; intanto il ciclo finisce, ma la pagina non lo sa
  visibilita(false);
  await avanza(3000);
  verifica("SUONO BUIO risveglio con gli stati di prima: niente allarme fantasma", suonaOra() === null, suonaOra());
  fotografiaNuova({ [TOTALE.entity_id]: "armed_away" });
  await avanza(1100);
  verifica("SUONO BUIO fotografia nuova, centrale reinserita: silenzio", suonaOra() === null, suonaOra());

  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  visibilita(true); congela(600000); visibilita(false);
  await avanza(2000);
  verifica("SUONO BUIO allarme ancora in corso, in attesa della fotografia: silenzio", suonaOra() === null, suonaOra());
  fotografiaNuova({}, { connected: false });
  await avanza(2000);
  verifica("SUONO BUIO Home Assistant non raggiungibile: silenzio", suonaOra() === null, suonaOra());
  fotografiaNuova({ [TOTALE.entity_id]: "triggered" }, { connected: true });
  await avanza(1100);
  verifica("SUONO BUIO ricollegato, allarme ancora in corso: riprende", suonaOra() === SUONO_ALLARME, suonaOra());

  // Accesso Guidato: la pagina si congela senza visibilitychange.
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  congela(7200000);
  await avanza(1100);
  verifica("SUONO BUIO senza visibilitychange: al primo giro tace", suonaOra() === null, suonaOra());
  await avanza(5000);
  verifica("SUONO BUIO e resta zitto finche' non arriva la fotografia", suonaOra() === null, suonaOra());
  fotografiaNuova({ [TOTALE.entity_id]: "disarmed" });
  await avanza(1100);
  verifica("SUONO BUIO fotografia nuova, disinserito: silenzio", suonaOra() === null, suonaOra());

  // Standby breve (10 s) senza visibilitychange: anche li' gli stati potrebbero essere vecchi.
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  await avanza(2000);
  congela(10000);
  await avanza(1100);
  verifica("SUONO BUIO di 10 s: al risveglio tace in attesa della fotografia", suonaOra() === null, suonaOra());
  fotografiaNuova({ [TOTALE.entity_id]: "triggered" });
  await avanza(1100);
  verifica("SUONO BUIO di 10 s, allarme ancora in corso: riprende", suonaOra() === SUONO_ALLARME, suonaOra());

  // Il risveglio per il tempo di ingresso (notifica che accende lo schermo): suona appena arriva.
  await nuovaPagina();
  visibilita(true); congela(3600000); visibilita(false);
  await avanza(1000);
  fotografiaNuova({ [TOTALE.entity_id]: "pending" });
  await avanza(1100);
  verifica("SUONO BUIO svegliato per il tempo di ingresso: suona", suonaOra() === SUONO_INGRESSO, suonaOra());

  // --- conferma col ping: il collegamento vivo non porta fotografie nuove se niente cambia ----
  // Come home-assistant-js-websocket: ping() torna una promessa che si risolve col pong;
  // «disconnected» quando il collegamento cade.
  const connessioneFinta = () => {
    const c = { attesi: [], ascolta: {}, chiamate: 0 };
    c.oggetto = {
      ping() {
        c.chiamate++;
        return new Promise((ok, ko) => c.attesi.push({ ok, ko }));
      },
      addEventListener(tipo, f) { (c.ascolta[tipo] = c.ascolta[tipo] || []).push(f); },
      removeEventListener(tipo, f) { c.ascolta[tipo] = (c.ascolta[tipo] || []).filter((g) => g !== f); },
    };
    c.pong = async () => { const x = c.attesi.shift(); if (x) x.ok(); await svuota(); };
    c.pongTutti = async () => { while (c.attesi.length) await c.pong(); };
    // Chiusura vera: «disconnected», i ping in sospeso rifiutati, frontend scollegato.
    c.chiude = async () => {
      (c.ascolta.disconnected || []).slice().forEach((f) => f());
      c.attesi.splice(0).forEach((x) => x.ko(new Error("chiuso")));
      radiceHA.hass = { ...radiceHA.hass, connected: false };
      await svuota();
    };
    // Riconnessione: «ready» (prima della fotografia), poi il frontend di nuovo collegato.
    c.pronto = async () => {
      (c.ascolta.ready || []).slice().forEach((f) => f());
      radiceHA.hass = { ...radiceHA.hass, connected: true };
      await svuota();
    };
    c.cade = () => (c.ascolta.disconnected || []).slice().forEach((f) => f());
    radiceHA.hass = { ...radiceHA.hass, connection: c.oggetto, connected: true };
    return c;
  };
  {
    // Scheda del PC nascosta durante l'allarme, HA quieto: il ping parte subito, al pong l'allarme
    // continua a scheda nascosta; tornata visibile, gia' confermato, niente ping.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true);
    verifica("SUONO PING da nascosta: un ping subito, intanto silenzio", c.chiamate === 1 && suonaOra() === null,
      `${c.chiamate} ${suonaOra()}`);
    await c.pong();
    verifica("SUONO PING da nascosta: al pong l'allarme in corso riprende", suonaOra() === SUONO_ALLARME, suonaOra());
    await avanza(30000);
    verifica("SUONO PING da nascosta: continua senza altri cambi", suonaOra() === SUONO_ALLARME, suonaOra());
    visibilita(false);
    verifica("SUONO PING tornata visibile, gia' confermato: niente ping, continua",
      c.chiamate === 1 && suonaOra() === SUONO_ALLARME, `${c.chiamate} ${suonaOra()}`);
  }
  {
    // Nascosta per 2 s senza pong (collegamento lento): al ritorno un ping nuovo, intanto silenzio.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true);
    await avanza(2000);
    visibilita(false);
    verifica("SUONO PING tornata visibile senza pong: un ping nuovo, intanto silenzio",
      c.chiamate === 2 && suonaOra() === null, `${c.chiamate} ${suonaOra()}`);
    await c.pongTutti();
    verifica("SUONO PING pong: l'allarme ancora in corso riprende subito", suonaOra() === SUONO_ALLARME, suonaOra());
  }
  {
    // iPad in standby 20 s senza visibilitychange (Accesso Guidato), niente cambia in HA.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    congela(20000);
    await avanza(1100);
    verifica("SUONO PING buio senza visibilitychange: tace e chiede il ping", suonaOra() === null && c.chiamate === 1,
      `${suonaOra()} ${c.chiamate}`);
    await c.pong();
    verifica("SUONO PING pong: riprende senza aspettare un evento", suonaOra() === SUONO_ALLARME, suonaOra());
  }
  {
    // Collegamento caduto mentre il ping aspetta: il pong che arriva dopo la riconnessione non
    // vale; vale la fotografia nuova della riconnessione.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    congela(7200000);
    await avanza(1100);
    c.cade();
    await c.pong();
    verifica("SUONO PING collegamento caduto: il pong non conta, silenzio", suonaOra() === null, suonaOra());
    fotografiaNuova({ [TOTALE.entity_id]: "armed_away" });
    await avanza(1100);
    verifica("SUONO PING riconnessione, fine ciclo: silenzio", suonaOra() === null, suonaOra());
  }
  {
    // I pong dei ping di prima dell'ultimo buio (o superati da un ping nuovo) non valgono.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); await avanza(1000); visibilita(false); // ping 1 e 2
    visibilita(true);                                        // ping 3: buio nuovo
    await c.pong(); await c.pong();
    verifica("SUONO PING i pong di prima dell'ultimo buio non valgono", suonaOra() === null && c.chiamate === 3,
      `${suonaOra()} ${c.chiamate}`);
    visibilita(false);
    verifica("SUONO PING di nuovo visibile: ping nuovo", c.chiamate === 4, c.chiamate);
    congela(20000);
    await avanza(1100);
    verifica("SUONO PING un altro buio prima del pong: ping nuovo", c.chiamate === 5, c.chiamate);
    await c.pong(); await c.pong();
    verifica("SUONO PING il pong del buio di prima non vale", suonaOra() === null, suonaOra());
    await c.pong();
    verifica("SUONO PING il pong dell'ultimo buio vale", suonaOra() === SUONO_ALLARME, suonaOra());
  }
  {
    // Evento consegnato prima del primo giro dopo il risveglio: la fotografia nuova non va
    // inghiottita come vecchia (il giro saltato l'ha gia' visto visibilitychange).
    await nuovaPagina();
    const c = connessioneFinta();
    visibilita(true); congela(30000); visibilita(false);
    await cambia(TOTALE.entity_id, "pending");
    verifica("SUONO PING ingresso arrivato appena sveglio: chiede un ping", c.attesi.length === 3,
      c.attesi.length);
    await c.pongTutti();
    verifica("SUONO PING ingresso arrivato appena sveglio: suona al pong", suonaOra() === SUONO_INGRESSO,
      suonaOra());
    await avanza(1100);
    verifica("SUONO PING e il giro dopo non lo zittisce", suonaOra() === SUONO_INGRESSO, suonaOra());
  }
  {
    // Scheda del PC in secondo piano da tanto (giri rallentati), collegamento vivo: un allarme
    // che arriva suona; il giro rallentato non va scambiato per un buio da nascosta.
    await nuovaPagina();
    const c = connessioneFinta();
    visibilita(true);
    congela(10000);
    await cambia(TOTALE.entity_id, "triggered");
    verifica("SUONO PING scheda nascosta, giri rallentati: ping anche da nascosta", c.attesi.length === 2,
      c.attesi.length);
    await c.pongTutti();
    await avanza(1100);
    verifica("SUONO PING scheda nascosta, giri rallentati: l'allarme che arriva suona",
      suonaOra() === SUONO_ALLARME, suonaOra());
    congela(70000); // giro rallentato di nuovo, col suono in corso
    await avanza(1000);
    await c.pongTutti();
    verifica("SUONO PING scheda nascosta: dopo un giro rallentato, confermato, continua",
      suonaOra() === SUONO_ALLARME, suonaOra());
    visibilita(false);
  }
  {
    // Fantasma: due ore di sonno, collegamento morto (nessun pong), allarme finito.
    await nuovaPagina();
    connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); congela(7200000); visibilita(false);
    await avanza(20000);
    verifica("SUONO PING collegamento morto, nessun pong: nessun fantasma", suonaOra() === null, suonaOra());
  }

  {
    // Ping chiesto quando la pagina si nasconde, poi congelata: il suo pong, letto al risveglio
    // prima di ogni giro e di visibilitychange (Accesso Guidato), ha attraversato il buio.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true);
    congela(7200000);
    await c.pong();
    verifica("SUONO CODA pong del ping di quando si e' nascosta, letto per primo: non vale",
      suonaOra() === null, suonaOra());
  }
  {
    // Frontend vecchio, senza ping e senza `connected`: a scheda nascosta l'allarme che arriva
    // suona (vale la fotografia) e continua.
    await nuovaPagina();
    visibilita(true);
    await cambia(TOTALE.entity_id, "triggered");
    await avanza(5000);
    verifica("SUONO VECCHIO senza ping ne' connected, scheda nascosta: suona e continua",
      suonaOra() === SUONO_ALLARME, suonaOra());
    visibilita(false);
  }

  // --- scheda nascosta che suona, collegamento caduto ---------------------------------------
  // Il frontend non si ricollega finche' la pagina non torna visibile (e la sospende da se' dopo
  // 5 minuti): il disinserimento non arriverebbe. Il suono si lascia; torna con la riconnessione
  // se l'allarme c'e' ancora. A pagina visibile un calo non zittisce (si ricollega da se').
  for (const fine of ["disarmed", "triggered"]) {
    await nuovaPagina();
    const c = connessioneFinta();
    visibilita(true);
    await cambia(TOTALE.entity_id, "triggered");
    await c.pongTutti();
    await avanza(1100);
    verifica(`SUONO NASCOSTA ${fine} allarme a scheda nascosta: suona`, suonaOra() === SUONO_ALLARME, suonaOra());
    await c.chiude();
    await avanza(1100);
    verifica(`SUONO NASCOSTA ${fine} collegamento caduto: il suono si lascia`, suonaOra() === null, suonaOra());
    await avanza(30000);
    verifica(`SUONO NASCOSTA ${fine} resta muto finche' non si ricollega`, suonaOra() === null, suonaOra());
    visibilita(false);
    await c.pronto();
    await avanza(1100);
    verifica(`SUONO NASCOSTA ${fine} ricollegato, prima della fotografia: silenzio`, suonaOra() === null, suonaOra());
    fotografiaNuova({ [TOTALE.entity_id]: fine });
    await avanza(1100);
    verifica(`SUONO NASCOSTA ${fine} fotografia della riconnessione`,
      suonaOra() === (fine === "triggered" ? SUONO_ALLARME : null), suonaOra());
  }
  {
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    await c.chiude();
    await avanza(3000);
    verifica("SUONO VISIBILE calo del collegamento: l'allarme continua", suonaOra() === SUONO_ALLARME, suonaOra());
  }

  // --- messaggi vecchi rimasti in coda durante il buio -------------------------------------
  // Allarme in corso, l'iPad va in standby; Home Assistant manda ancora aggiornamenti (allarme in
  // corso), poi chiude il collegamento; intanto si disinserisce. Al risveglio arrivano prima i
  // messaggi vecchi (fotografie nuove, ma vecchie), poi la chiusura, poi la riconnessione.
  const messaggiVecchi = async () => {
    await cambia("binary_sensor.porta", "on");
    await cambia("binary_sensor.porta", "off");
  };
  const fineRisveglio = async (c, totale) => {
    await c.chiude();
    await avanza(1500);
    verifica(`SUONO CODA ${ordine} chiuso il collegamento: silenzio`, suonaOra() === null, suonaOra());
    await c.pronto();
    await avanza(1100); // un giro prima della fotografia: gli stati sono ancora i vecchi
    verifica(`SUONO CODA ${ordine} ricollegato, prima della fotografia: silenzio`, suonaOra() === null, suonaOra());
    fotografiaNuova({ [TOTALE.entity_id]: totale });
    await avanza(1100);
  };
  let ordine = "";
  for (ordine of ["A", "B", "C"]) {
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    if (ordine !== "C") visibilita(true);
    congela(7200000);
    if (ordine === "A") visibilita(false);          // visibilitychange per primo
    if (ordine === "B") await avanza(1000);         // un giro a pagina ancora nascosta
    await messaggiVecchi();                         // C: Accesso Guidato, nessun visibilitychange
    verifica(`SUONO CODA ${ordine} messaggi vecchi al risveglio: niente allarme fantasma`, suonaOra() === null,
      suonaOra());
    if (ordine === "B") {
      visibilita(false);
      verifica("SUONO CODA B poi visibile: ancora silenzio", suonaOra() === null, suonaOra());
    }
    await fineRisveglio(c, "disarmed");
    verifica(`SUONO CODA ${ordine} fotografia della riconnessione, disinserito: silenzio`, suonaOra() === null,
      suonaOra());
  }
  {
    ordine = "ancora";
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); congela(7200000); visibilita(false);
    await messaggiVecchi();
    await fineRisveglio(c, "triggered");
    verifica("SUONO CODA allarme ancora in corso: riprende alla fotografia della riconnessione",
      suonaOra() === SUONO_ALLARME, suonaOra());
    // Un altro standby, sulla stessa pagina: la riconnessione di prima non vale piu'.
    visibilita(true); congela(7200000); visibilita(false);
    await messaggiVecchi();
    verifica("SUONO CODA secondo standby: la riconnessione del primo non conta, silenzio", suonaOra() === null,
      suonaOra());
  }
  {
    // Risveglio a pagina visibile, pong prima del primo giro: riprende subito, senza aspettarlo.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); congela(600000); visibilita(false);
    await c.pong(); // il ping di quando si e' nascosta: il pong ha attraversato il buio
    verifica("SUONO CODA pong del ping di prima del buio, letto per primo: non vale", suonaOra() === null,
      suonaOra());
    await c.pong();
    verifica("SUONO CODA pong appena svegli, prima del giro: riprende subito", suonaOra() === SUONO_ALLARME,
      suonaOra());
  }
  {
    // Collegamento vivo: i messaggi arrivati al risveglio sono confermati dal pong.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); congela(600000); visibilita(false);
    await messaggiVecchi();
    verifica("SUONO CODA collegamento vivo: silenzio fino al pong", suonaOra() === null, suonaOra());
    await c.pongTutti();
    verifica("SUONO CODA collegamento vivo, allarme in corso: riprende al pong", suonaOra() === SUONO_ALLARME,
      suonaOra());
  }
  {
    // Ping partito a pagina appena nascosta (un messaggio prima del congelamento), pong letto al
    // risveglio prima di ogni giro: e' di prima del buio, non vale.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true);
    await cambia("binary_sensor.porta", "on");
    verifica("SUONO CODA messaggio a pagina nascosta: ping", c.attesi.length === 2, c.attesi.length);
    congela(7200000);
    await c.pong();
    verifica("SUONO CODA pong che ha attraversato il buio: non vale", suonaOra() === null, suonaOra());
    await avanza(1000);
    verifica("SUONO CODA il giro dopo chiede un ping nuovo", c.attesi.length === 2 && suonaOra() === null,
      `${c.attesi.length} ${suonaOra()}`);
    visibilita(false);
    await c.pongTutti();
    verifica("SUONO CODA pong nuovo: allarme in corso, riprende", suonaOra() === SUONO_ALLARME, suonaOra());
  }
  {
    // Pong arrivato prima del congelamento (suono richiesto a pagina nascosta), poi al risveglio un
    // giro a pagina ancora nascosta: il buio va rifatto anche da nascosta.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true);
    await cambia("binary_sensor.porta", "on");
    await c.pongTutti();
    verifica("SUONO CODA confermato a pagina nascosta: suona", suonaOra() === SUONO_ALLARME, suonaOra());
    congela(7200000);
    await avanza(1000);
    verifica("SUONO CODA giro da nascosta dopo il buio: il suono si lascia", suonaOra() === null, suonaOra());
    visibilita(false);
    await avanza(1100);
    verifica("SUONO CODA poi visibile, senza conferma: silenzio", suonaOra() === null, suonaOra());
  }
  {
    // Frontend senza l'evento «ready»: dopo la chiusura la fotografia della riconnessione chiede un
    // ping nuovo (quello di prima l'ha rifiutato la chiusura), e vale il pong.
    await nuovaPagina();
    const c = connessioneFinta();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); congela(7200000); visibilita(false);
    await messaggiVecchi();
    await c.chiude();
    fotografiaNuova({ [TOTALE.entity_id]: "triggered" }, { connected: true });
    await avanza(1100);
    verifica("SUONO CODA senza ready: la fotografia della riconnessione chiede un ping",
      c.attesi.length === 1 && suonaOra() === null, `${c.attesi.length} ${suonaOra()}`);
    await c.pongTutti();
    verifica("SUONO CODA senza ready: al pong l'allarme in corso riprende", suonaOra() === SUONO_ALLARME, suonaOra());
  }
  {
    // Frontend senza ping (molto vecchio): vale la fotografia nuova, come prima.
    await nuovaPagina();
    await cambia(TOTALE.entity_id, "triggered");
    visibilita(true); congela(600000); visibilita(false);
    await avanza(1100);
    fotografiaNuova({ [TOTALE.entity_id]: "triggered" });
    await avanza(1100);
    verifica("SUONO CODA senza ping: la fotografia nuova vale", suonaOra() === SUONO_ALLARME, suonaOra());
  }

  // --- allarme senza passare dall'ingresso, e gia' in corso all'avvio -------
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  verifica("SUONO allarme diretto (zona istantanea): suono d'allarme", suonaOra() === SUONO_ALLARME, suonaOra());
  await nuovaPagina({ totale: "triggered" });
  verifica("SUONO allarme gia' in corso quando la pagina si apre: suona subito",
    suonaOra() === SUONO_ALLARME, suonaOra());
  await nuovaPagina({ totale: "pending" });
  verifica("SUONO ingresso gia' in corso quando la pagina si apre: suona subito",
    suonaOra() === SUONO_INGRESSO, suonaOra());

  // --- l'evento arriva prima che il frontend aggiorni gli stati -------------
  await nuovaPagina();
  cambiaSenzaEvento(TOTALE.entity_id, "pending");
  await avanza(1100);
  verifica("SUONO stato cambiato senza evento: il giro di 1 s lo trova", suonaOra() === SUONO_INGRESSO, suonaOra());
  cambiaSenzaEvento(TOTALE.entity_id, "disarmed");
  await avanza(1100);
  verifica("SUONO disinserito senza evento: il giro di 1 s lo ferma", suonaOra() === null, suonaOra());

  // --- due programmi --------------------------------------------------------
  await nuovaPagina({ notte: "armed_night" });
  await cambia(TOTALE.entity_id, "pending");
  await cambia(NOTTE.entity_id, "triggered");
  verifica("SUONO due programmi: l'allarme vince sull'ingresso", suonaOra() === SUONO_ALLARME, suonaOra());
  await cambia(NOTTE.entity_id, "disarmed");
  verifica("SUONO disinserito quello in allarme: torna l'ingresso dell'altro", suonaOra() === SUONO_INGRESSO, suonaOra());
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("SUONO disinseriti tutti e due: silenzio", suonaOra() === null, suonaOra());

  // --- i cancelli -----------------------------------------------------------
  for (const [nome, opzioni] of [
    ["funzione spenta", { tastierino: false }],
    ["dispositivo non abilitato", { dispositivi: [] }],
    ["dispositivo senza identita'", { identita: false }],
  ]) {
    await nuovaPagina(opzioni);
    await cambia(TOTALE.entity_id, "pending");
    await cambia(TOTALE.entity_id, "triggered");
    await avanza(3000);
    verifica(`SUONO CONTROPROVA ${nome}: nessun audio creato`, audio.istanze.length === 0,
      `istanze=${audio.istanze.length}`);
    verifica(`SUONO CONTROPROVA ${nome}: niente suonatore comune`, contesto.__nexusSuonatore === undefined);
  }
  await nuovaPagina({ ingresso: false });
  await cambia(TOTALE.entity_id, "pending");
  await avanza(2000);
  verifica("SUONO CONTROPROVA versione del gateway illeggibile (ingresso non distinto): `pending` non suona",
    audio.istanze.length === 0, `istanze=${audio.istanze.length}`);
  await cambia(TOTALE.entity_id, "triggered");
  verifica("SUONO versione illeggibile: l'allarme invece suona", suonaOra() === SUONO_ALLARME, suonaOra());

  // --- revoca, programma tolto, mappa assente -------------------------------
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  await cambiaMappa({ dispositivi_preallarme: [] });
  verifica("SUONO revocato dalle opzioni mentre suona: silenzio", suonaOra() === null, suonaOra());
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  await cambiaMappa({ programmi: [NOTTE].map((p) => ({ ...p, zone_aperte: null })) });
  verifica("SUONO programma tolto dalla mappa: silenzio", suonaOra() === null, suonaOra());
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  {
    const vecchio = radiceHA.hass.states[MAPPA];
    radiceHA.hass = { ...radiceHA.hass, states: { ...radiceHA.hass.states, [MAPPA]: stato(MAPPA, "unavailable", {}) } };
    await avanza(3000);
    verifica("SUONO mappa assente per un momento (integrazione che si ricarica): continua",
      suonaOra() === SUONO_ALLARME, suonaOra());
    radiceHA.hass = { ...radiceHA.hass, states: { ...radiceHA.hass.states, [MAPPA]: vecchio } };
    await cambia(TOTALE.entity_id, "disarmed");
    verifica("SUONO tornata la mappa, disinserito: silenzio", suonaOra() === null, suonaOra());
  }
  // Mappa sparita del tutto (integrazione disattivata, o non caricata dopo un riavvio): i programmi
  // sono entita' MQTT e restano; il loro stato noto ferma il suono anche senza mappa.
  for (const [nome, finale] of [["disinserito", "disarmed"], ["fine ciclo", "armed_away"]]) {
    await nuovaPagina();
    await cambia(TOTALE.entity_id, "triggered");
    const senza = { ...radiceHA.hass.states };
    delete senza[MAPPA];
    radiceHA.hass = { ...radiceHA.hass, states: senza };
    await avanza(2000);
    verifica(`SUONO mappa sparita (${nome}): finche' e' in allarme continua`, suonaOra() === SUONO_ALLARME, suonaOra());
    await cambia(TOTALE.entity_id, "unavailable");
    await avanza(2000);
    verifica(`SUONO mappa sparita (${nome}): programma non disponibile, continua`, suonaOra() === SUONO_ALLARME, suonaOra());
    await cambia(TOTALE.entity_id, finale);
    await avanza(1100);
    verifica(`SUONO mappa sparita, poi ${nome}: silenzio`, suonaOra() === null, suonaOra());
  }
  {
    await nuovaPagina({ notte: "armed_night" });
    await cambia(TOTALE.entity_id, "pending");
    await cambia(NOTTE.entity_id, "triggered");
    const senza = { ...radiceHA.hass.states };
    delete senza[MAPPA];
    radiceHA.hass = { ...radiceHA.hass, states: senza };
    await cambia(NOTTE.entity_id, "disarmed");
    await avanza(1100);
    verifica("SUONO mappa sparita, finito l'allarme dell'altro: torna l'ingresso ancora in corso",
      suonaOra() === SUONO_INGRESSO, suonaOra());
    await cambia(TOTALE.entity_id, "disarmed");
    await avanza(1100);
    verifica("SUONO mappa sparita, disinseriti tutti e due: silenzio", suonaOra() === null, suonaOra());
  }
  {
    // Mappa sparita durante il tempo di ingresso: il programma passa all'allarme e il suono lo
    // segue, coi file dell'ultima mappa vista.
    await nuovaPagina();
    await cambia(TOTALE.entity_id, "pending");
    const senza = { ...radiceHA.hass.states };
    delete senza[MAPPA];
    radiceHA.hass = { ...radiceHA.hass, states: senza };
    await avanza(1100);
    verifica("SUONO mappa sparita durante l'ingresso: continua l'ingresso", suonaOra() === SUONO_INGRESSO, suonaOra());
    await cambia(TOTALE.entity_id, "triggered");
    await avanza(1100);
    verifica("SUONO mappa sparita, scatta l'allarme: suona l'allarme", suonaOra() === SUONO_ALLARME, suonaOra());
    await cambia(TOTALE.entity_id, "pending");
    await avanza(1100);
    verifica("SUONO mappa sparita, di nuovo pending: torna l'ingresso", suonaOra() === SUONO_INGRESSO, suonaOra());
    await cambia(TOTALE.entity_id, "disarmed");
    await avanza(1100);
    verifica("SUONO mappa sparita, disinserito: silenzio", suonaOra() === null, suonaOra());
    await cambia(TOTALE.entity_id, "triggered");
    await avanza(1100);
    verifica("SUONO mappa sparita: un allarme nuovo senza mappa non suona (i dispositivi li dice la mappa)",
      suonaOra() === null, suonaOra());
  }
  {
    // Suono cambiato nella mappa mentre suona (opzioni cambiate): vale il nuovo, anche dopo,
    // se la mappa sparisce.
    const NUOVO = "/local/ingresso_nuovo.wav";
    await nuovaPagina();
    await cambia(TOTALE.entity_id, "pending");
    await cambiaMappa({ suono_ingresso: NUOVO });
    await avanza(1100);
    verifica("SUONO suono dell'ingresso cambiato nella mappa: suona il nuovo", suonaOra() === NUOVO, suonaOra());
    const senza = { ...radiceHA.hass.states };
    delete senza[MAPPA];
    radiceHA.hass = { ...radiceHA.hass, states: senza };
    await avanza(1100);
    verifica("SUONO e sparita la mappa resta il nuovo", suonaOra() === NUOVO, suonaOra());
  }
  {
    // Senza mappa un altro programma non entra: non si sa se e' di questa centrale.
    await nuovaPagina({ notte: "armed_night" });
    await cambia(TOTALE.entity_id, "pending");
    const senza = { ...radiceHA.hass.states };
    delete senza[MAPPA];
    radiceHA.hass = { ...radiceHA.hass, states: senza };
    await cambia(NOTTE.entity_id, "triggered");
    await avanza(1100);
    verifica("SUONO mappa sparita: un altro programma in allarme non entra, resta l'ingresso",
      suonaOra() === SUONO_INGRESSO, suonaOra());
    await cambia(TOTALE.entity_id, "disarmed");
    await avanza(1100);
  }

  // --- file che non si carica (rete appena tornata) --------------------------
  // Come il browser vero: dopo l'errore `paused` resta falso, l'elemento non lo cambia.
  const guastoAudio = () => {
    const a = audio.istanze[audio.istanze.length - 1];
    a.error = { code: 2 };
    (a.ascoltatori.error || []).forEach((f) => f({ type: "error" }));
  };
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  {
    const s0 = audio.suoni.length;
    guastoAudio();
    await avanza(4000);
    verifica("SUONO file non caricato: risulta fermo e non si riprova ogni 3 s",
      suonaOra() === null && audio.suoni.length === s0, `${suonaOra()} suoni=${audio.suoni.length - s0}`);
    await avanza(12000);
    verifica("SUONO file non caricato: dopo 15 s si riprova e l'allarme suona",
      suonaOra() === SUONO_ALLARME && audio.suoni.length === s0 + 1, `${suonaOra()} suoni=${audio.suoni.length - s0}`);
  }
  await cambia(TOTALE.entity_id, "disarmed");

  // --- insieme al videocitofono nello stesso suonatore ----------------------
  // Il videocitofono vero chiede la targa con suonaVolte (due giri) e lo stesso id per tutta la
  // chiamata. Un suono a ripetizione di un'altra fonte (`chiedi`) invece torna dopo l'allarme.
  await nuovaPagina();
  await cambia(TOTALE.entity_id, "triggered");
  contesto.__nexusSuonatore.chiedi("altra_fonte", "/local/altro.wav", 20);
  await svuota();
  verifica("SUONO con un altro suono a ripetizione (20), l'allarme (40) resta sopra",
    suonaOra() === SUONO_ALLARME, suonaOra());
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("SUONO disinserito: torna l'altro suono a ripetizione", suonaOra() === "/local/altro.wav", suonaOra());
  contesto.__nexusSuonatore.lascia("altra_fonte");
  await svuota();
  verifica("SUONO lasciato l'altro: silenzio", suonaOra() === null, suonaOra());
  {
    const TARGA = "/nexus_videocitofono/suoni/nexus_campanello.wav";
    const S = contesto.__nexusSuonatore;
    // Targa che squilla durante l'ingresso: in coda (attesa 60 s), suona dopo il disinserimento.
    await cambia(TOTALE.entity_id, "pending");
    S.suonaVolte("vdc_targa", TARGA, 20, "targa1", 2, 60000);
    await svuota();
    verifica("SUONO targa durante l'ingresso: resta l'ingresso (30 sopra 20)", suonaOra() === SUONO_INGRESSO, suonaOra());
    await cambia(TOTALE.entity_id, "disarmed");
    verifica("SUONO disinserito entro l'attesa: suona la targa in coda", suonaOra() === TARGA, suonaOra());
    S.lascia("vdc_targa");
    await svuota();
    // Campanello gia' partito e interrotto dall'ingresso: non riprende (sarebbe fuori tempo),
    // nemmeno se il videocitofono lo richiede con lo stesso id.
    S.suonaVolte("vdc_targa", TARGA, 20, "targa2", 2, 60000);
    await svuota();
    verifica("SUONO (campanello partito)", suonaOra() === TARGA, suonaOra());
    await cambia(TOTALE.entity_id, "pending");
    verifica("SUONO arriva l'ingresso: interrompe il campanello", suonaOra() === SUONO_INGRESSO, suonaOra());
    await cambia(TOTALE.entity_id, "disarmed");
    S.suonaVolte("vdc_targa", TARGA, 20, "targa2", 2, 60000);
    await svuota();
    verifica("SUONO disinserito: il campanello interrotto non riprende", suonaOra() === null, suonaOra());
    S.lascia("vdc_targa");
    await svuota();
  }

  // --- iOS che blocca: avviso, niente tentativi a vuoto ---------------------
  await nuovaPagina();
  audio.modo = "bloccato";
  await cambia(TOTALE.entity_id, "pending");
  const tentativi = audio.suoni.length;
  verifica("SUONO bloccato da iOS: compare l'avviso", Boolean(corpo.figli.find((f) => f && f.id === "nexus-suonatore-avviso")),
    corpo.figli.map((f) => f && (f.id || f.tagName)).join(","));
  await avanza(10000);
  verifica("SUONO bloccato: nessun tentativo a vuoto ogni 3 s", audio.suoni.length === tentativi,
    `${audio.suoni.length - tentativi} in piu'`);
  await cambia(TOTALE.entity_id, "disarmed");
  verifica("SUONO bloccato, poi disinserito: l'avviso se ne va",
    !corpo.figli.find((f) => f && f.id === "nexus-suonatore-avviso"));

  // --- bloccato e file che non si legge: al tocco l'avviso se ne va (la causa e' il file) ----
  await nuovaPagina();
  audio.modo = "bloccatoRotto";
  await cambia(TOTALE.entity_id, "pending");
  const avvisoInPagina = () => Boolean(corpo.figli.find((f) => f && f.id === "nexus-suonatore-avviso"));
  verifica("SUONO bloccato e file rotto: compare l'avviso", avvisoInPagina());
  audio.gesto = true;
  (ascoltatoriDocumento.pointerdown || []).slice().forEach((f) => f({ type: "pointerdown" }));
  audio.gesto = false;
  await svuota();
  verifica("SUONO bloccato e file rotto: al tocco il file non si legge, l'avviso se ne va", !avvisoInPagina());
  await avanza(4000);
  verifica("SUONO bloccato e file rotto: e non torna da solo", !avvisoInPagina());
  await cambia(TOTALE.entity_id, "disarmed");

  // --- Safari: a pagina nascosta un suono non parte senza un gesto ---------------------------
  // Il rifiuto a pagina nascosta non e' un blocco: niente avviso, e tornata visibile riparte
  // senza tocco. A pagina visibile un rifiuto resta un blocco (prova «bloccato da iOS» sopra).
  {
    await nuovaPagina();
    const c = connessioneFinta();
    audio.modo = "nascostaNega";
    await cambia(TOTALE.entity_id, "triggered");
    verifica("SUONO SAFARI visibile: suona", suonaOra() === SUONO_ALLARME, suonaOra());
    visibilita(true);
    await c.pongTutti();
    verifica("SUONO SAFARI nascosta, il suono rifiutato: niente avviso", suonaOra() === null && !avvisoInPagina(),
      `${suonaOra()} ${avvisoInPagina()}`);
    await avanza(12000);
    verifica("SUONO SAFARI nascosta: ancora niente avviso", !avvisoInPagina());
    visibilita(false);
    await svuota();
    verifica("SUONO SAFARI tornata visibile: l'allarme riparte senza tocco", suonaOra() === SUONO_ALLARME && !avvisoInPagina(),
      `${suonaOra()} ${avvisoInPagina()}`);
    await cambia(TOTALE.entity_id, "disarmed");
    verifica("SUONO SAFARI disinserito: silenzio", suonaOra() === null, suonaOra());
  }
  audio.modo = "ok";

  await proveRicarica(visibilita, congela, fotografiaNuova);
}

// ---------------------------------------------------------------------------
// Ricarica dopo un aggiornamento (dalla 2.12.0)
// ---------------------------------------------------------------------------
// La pagina ha caricato il guardiano 2.12.0 (indirizzo nello script di Home Assistant); la mappa
// dice la versione registrata adesso. Pagina, memoria della pagina e ricarica finte.
async function proveRicarica(visibilita, congela, fotografiaNuova) {
  const PERCORSO = "/nexus_tecnoalarm_local/nexus-tecnoalarm-guardiano.js";
  const pagina = { ricariche: 0, script: [], id: new Set(), memoria: new Map(), memoriaModo: "ok" };
  contesto.location = { pathname: "/lovelace/casa", search: "", reload() { pagina.ricariche++; } };
  contesto.sessionStorage = {
    getItem: (k) => {
      if (pagina.memoriaModo === "rotta") throw new Error("SecurityError");
      return pagina.memoria.has(k) ? pagina.memoria.get(k) : null;
    },
    setItem: (k, v) => {
      if (pagina.memoriaModo === "rotta") throw new Error("SecurityError");
      if (pagina.memoriaModo === "muta") return; // non tiene niente, senza errori
      pagina.memoria.set(k, String(v));
    },
  };
  contesto.document.getElementsByTagName = (tag) => (tag === "script" ? pagina.script : []);
  contesto.document.getElementById = (id) => (pagina.id.has(id) ? { id } : null);
  const scriptHA = (v) => ({
    src: "",
    textContent: `window.__haLoadExtraModules = function () {import("${PERCORSO}?v=${v}").catch(function (err) {` +
      `console.error("Failed to load extra module ${PERCORSO}?v=${v}", err);});};`,
  });
  // Pagina nuova: guardiano 2.12.0 nella pagina, memoria della pagina vuota (salvo `tieni`).
  const apri = async (opzioni = {}, { v = "2.12.0", tieni = false, script } = {}) => {
    pagina.ricariche = 0;
    pagina.script = script || [scriptHA(v)];
    pagina.id.clear();
    pagina.memoriaModo = "ok";
    if (!tieni) pagina.memoria.clear();
    contesto.location.pathname = "/lovelace/casa";
    contesto.location.search = "";
    await nuovaPagina(opzioni);
  };
  const tocca = (tipo = "pointerdown") =>
    (ascoltatoriDocumento[tipo] || []).slice().forEach((f) => f({ type: tipo }));
  const CHIAVE = "nexus_tecnoalarm_ricarica";

  // --- il caso che conta ---
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.0" });
  await avanza(70000);
  verifica("RICARICA stessa versione: niente", pagina.ricariche === 0, pagina.ricariche);
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(1100);
  verifica("RICARICA versione nuova a riposo: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  verifica("RICARICA segnata nella memoria della pagina", pagina.memoria.get(CHIAVE) === "2.12.1",
    pagina.memoria.get(CHIAVE));
  await avanza(10000);
  verifica("RICARICA una volta sola", pagina.ricariche === 1, pagina.ricariche);

  // Ricaricata, ma col guardiano vecchio (pagina dalla cache): nessun giro a vuoto.
  await apri({}, { tieni: true });
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(70000);
  verifica("RICARICA pagina ricaricata ancora vecchia: non si ricarica di nuovo", pagina.ricariche === 0,
    pagina.ricariche);
  await cambiaMappa({ guardiano_v: "2.12.2" });
  await avanza(1100);
  verifica("RICARICA un'altra versione dopo: si ricarica", pagina.ricariche === 1, pagina.ricariche);

  // Primo minuto dalla apertura della pagina: vale come un tocco.
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(50000);
  verifica("RICARICA nel primo minuto dall'apertura: aspetta", pagina.ricariche === 0, pagina.ricariche);
  await avanza(12000);
  verifica("RICARICA passato il minuto: si ricarica", pagina.ricariche === 1, pagina.ricariche);

  // Il src di un tag <script> (frontend vecchio), indirizzo completo.
  await apri({}, { script: [{ src: `http://casa.local:8123${PERCORSO}?v=2.12.0`, textContent: "" }] });
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA dal src di un tag script: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Altri script prima, compreso uno di un'altra integrazione con lo stesso schema.
  await apri({}, { script: [{ src: "/frontend_latest/app.js", textContent: "" },
    { src: "", textContent: 'import("/nexus_videocitofono/guardian.js?v=2.12.1");' }, scriptHA("2.12.0")] });
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA la versione e' quella del proprio indirizzo", pagina.ricariche === 1, pagina.ricariche);
  // Solo lo script vero di Home Assistant col guardiano di un'altra integrazione.
  await apri({}, { script: [{ src: "", textContent: 'window.__haLoadExtraModules = function () {' +
    'import("/nexus_videocitofono/guardian.js?v=9.9.9").catch(function (err) {' +
    'console.error("Failed to load extra module /nexus_videocitofono/guardian.js?v=9.9.9", err);});};' }] });
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA senza il proprio indirizzo nella pagina: niente", pagina.ricariche === 0, pagina.ricariche);

  // --- i cancelli ---
  await apri({ dispositivi: [] });
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(70000);
  verifica("RICARICA dispositivo non abilitato: niente", pagina.ricariche === 0, pagina.ricariche);
  await apri({ tastierino: false });
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(70000);
  verifica("RICARICA tastierino automatico spento: niente", pagina.ricariche === 0, pagina.ricariche);
  await apri();
  await cambiaMappa({ guardiano_v: null });
  await avanza(70000);
  verifica("RICARICA mappa senza versione (integrazione vecchia): niente", pagina.ricariche === 0, pagina.ricariche);

  // Tempo di ingresso: tastierino aperto e suono; finito, si ricarica.
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA (prima prova: ricaricata)", pagina.ricariche === 1, pagina.ricariche);
  await apri();
  await cambia(TOTALE.entity_id, "pending");
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(70000);
  verifica("RICARICA in tempo di ingresso: niente", pagina.ricariche === 0 && Boolean(tastierinoAperto()),
    `${pagina.ricariche} ${Boolean(tastierinoAperto())}`);
  await cambia(TOTALE.entity_id, "triggered");
  await avanza(5000);
  verifica("RICARICA in allarme: niente", pagina.ricariche === 0, pagina.ricariche);
  await cambia(TOTALE.entity_id, "disarmed");
  await avanza(1100);
  verifica("RICARICA disinserito: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Allarme senza suono in pagina (file non indicato): si aspetta lo stesso.
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1", suono_allarme: null });
  await cambia(TOTALE.entity_id, "triggered");
  await avanza(70000);
  verifica("RICARICA allarme senza suono in pagina: niente", pagina.ricariche === 0 && suonaOra() === null,
    `${pagina.ricariche} ${suonaOra()}`);
  await cambia(TOTALE.entity_id, "disarmed");
  await avanza(1100);
  verifica("RICARICA allarme senza suono, disinserito: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Tastierino chiuso a mano durante l'ingresso: il suono continua, e si aspetta.
  await apri();
  await cambia(TOTALE.entity_id, "pending");
  await cambiaMappa({ guardiano_v: "2.12.1" });
  const cartaRicarica = montate()[0];
  if (cartaRicarica) cartaRicarica._chiudiDialogo();
  await avanza(70000);
  verifica("RICARICA ingresso col tastierino chiuso a mano: niente",
    pagina.ricariche === 0 && montate().length === 0 && suonaOra() === SUONO_INGRESSO,
    `${pagina.ricariche} ${montate().length} ${suonaOra()}`);
  await cambia(TOTALE.entity_id, "disarmed");
  // Gateway vecchio: «pending» non suona e non apre niente, ma si aspetta lo stesso.
  await apri({ ingresso: false });
  await cambia(NOTTE.entity_id, "pending");
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(70000);
  verifica("RICARICA programma in pending su un gateway vecchio: niente", pagina.ricariche === 0, pagina.ricariche);
  await cambia(NOTTE.entity_id, "armed_night");
  await avanza(1100);
  verifica("RICARICA gateway vecchio, finito il pending: si ricarica", pagina.ricariche === 1, pagina.ricariche);

  // Tocchi.
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(55000);
  tocca();
  await avanza(30000);
  verifica("RICARICA tocco da meno di un minuto: aspetta", pagina.ricariche === 0, pagina.ricariche);
  tocca("keydown");
  await avanza(40000);
  verifica("RICARICA tasto da meno di un minuto: aspetta", pagina.ricariche === 0, pagina.ricariche);
  await avanza(21000);
  verifica("RICARICA un minuto senza tocchi: si ricarica", pagina.ricariche === 1, pagina.ricariche);

  // Il videocitofono: suono in corso o in attesa, plancia aperta.
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA (ricaricata)", pagina.ricariche === 1, pagina.ricariche);
  await apri();
  // Un ingresso finito crea il suonatore (dove non si e' mai suonato non c'e').
  await cambia(TOTALE.entity_id, "pending");
  await cambia(TOTALE.entity_id, "disarmed");
  await avanza(50000);
  const S = contesto.__nexusSuonatore;
  S.suonaVolte("vdc_targa", "/nexus_videocitofono/suoni/nexus_campanello.wav", 20, "t1", 2, 60000);
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(20000);
  verifica("RICARICA campanello del videocitofono in corso: niente", pagina.ricariche === 0, pagina.ricariche);
  S.lascia("vdc_targa");
  await avanza(1100);
  verifica("RICARICA finito il campanello: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  pagina.id.add("nexus-vdc-overlay");
  await avanza(70000);
  verifica("RICARICA plancia del videocitofono aperta: niente", pagina.ricariche === 0, pagina.ricariche);
  pagina.id.delete("nexus-vdc-overlay");
  await avanza(1100);
  verifica("RICARICA plancia chiusa: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Il videocitofono dalla 0.3.16 dice se e' occupato (anche una conversazione dalla card).
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  let vdcOccupato = true;
  contesto.__nexusVdcOccupato = () => vdcOccupato;
  await avanza(70000);
  verifica("RICARICA videocitofono occupato: niente", pagina.ricariche === 0, pagina.ricariche);
  vdcOccupato = false;
  await avanza(1100);
  verifica("RICARICA videocitofono libero: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  delete contesto.__nexusVdcOccupato;

  // Pannelli: solo le plance e la Panoramica coi suoi riepiloghi; mai una plancia in modifica.
  for (const [pannello, ricerca, atteso, nome] of [
    ["config", "", 0, "impostazioni"],
    ["developer-tools", "", 0, "strumenti per sviluppatori"],
    ["hassio", "", 0, "componenti aggiuntivi"],
    ["profile", "", 0, "profilo"],
    ["core_configurator", "", 0, "pannello di un add-on (File editor)"],
    ["pannello-personalizzato", "", 0, "pannello personalizzato"],
    ["pannello-sconosciuto", "", 0, "pannello che non c'e' fra i pannelli"],
    ["", "", 0, "pannello non ancora noto"],
    ["lovelace", "?edit=1", 0, "plancia in modifica"],
    ["lovelace", "?foo=2&edit=1", 0, "plancia in modifica (secondo parametro)"],
    ["configurazione-casa", "", 1, "plancia che comincia per «config»"],
    ["home", "", 1, "Panoramica"],
    ["map", "", 1, "plancia Mappa"],
    ["light", "", 1, "riepilogo Luci della Panoramica"],
    ["security", "", 1, "riepilogo Sicurezza della Panoramica"],
    ["climate", "", 1, "riepilogo Clima della Panoramica"],
    ["maintenance", "", 1, "riepilogo Manutenzione della Panoramica"],
    ["lovelace", "?edit=0", 1, "edit=0"],
  ]) {
    await apri();
    radiceHA.hass = { ...radiceHA.hass, panelUrl: pannello };
    contesto.location.search = ricerca;
    await cambiaMappa({ guardiano_v: "2.12.1" });
    await avanza(61000);
    verifica(`RICARICA pannello ${nome}: ${atteso ? "si ricarica" : "niente"}`, pagina.ricariche === atteso,
      pagina.ricariche);
  }
  await apri();
  radiceHA.hass = { ...radiceHA.hass, panels: undefined };
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA senza l'elenco dei pannelli: niente", pagina.ricariche === 0, pagina.ricariche);
  // Fuoco in un riquadro esterno (iframe in una plancia): li' i tocchi non si vedono.
  for (const [fuoco, atteso, nome] of [
    [{ tagName: "IFRAME" }, 0, "fuoco in un iframe"],
    [{ tagName: "HOME-ASSISTANT", shadowRoot: { activeElement: { tagName: "HUI-IFRAME-CARD",
      shadowRoot: { activeElement: { tagName: "IFRAME" } } } } }, 0, "fuoco in un iframe dentro gli shadow root"],
    [{ tagName: "HOME-ASSISTANT", shadowRoot: { activeElement: { tagName: "HUI-ENTITIES-CARD",
      shadowRoot: { activeElement: null } } } }, 1, "fuoco su un altro elemento"],
  ]) {
    await apri();
    contesto.document.activeElement = fuoco;
    await cambiaMappa({ guardiano_v: "2.12.1" });
    await avanza(61000);
    verifica(`RICARICA ${nome}: ${atteso ? "si ricarica" : "niente"}`, pagina.ricariche === atteso,
      pagina.ricariche);
  }
  delete contesto.document.activeElement;
  // Finestra di Home Assistant aperta: il suo gestore la segna nella history della pagina.
  await apri();
  contesto.history = { state: { dialog: "dialog-area-registry-detail" } };
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA finestra di Home Assistant aperta: niente", pagina.ricariche === 0, pagina.ricariche);
  contesto.history = { state: { opensDialog: true } };
  await avanza(1100);
  verifica("RICARICA finestra chiusa: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  delete contesto.history;

  // Memoria della pagina inservibile: senza, niente (eviterebbe i giri a vuoto).
  await apri();
  pagina.memoriaModo = "rotta";
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA memoria della pagina che lancia: niente", pagina.ricariche === 0, pagina.ricariche);
  await apri();
  pagina.memoriaModo = "muta";
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA memoria della pagina che non tiene: niente", pagina.ricariche === 0, pagina.ricariche);

  // Collegamento e risveglio.
  await apri();
  await cambiaMappa({ guardiano_v: "2.12.1" });
  radiceHA.hass = { ...radiceHA.hass, connected: false };
  await avanza(70000);
  verifica("RICARICA Home Assistant scollegato: niente", pagina.ricariche === 0, pagina.ricariche);
  radiceHA.hass = { ...radiceHA.hass, connected: true };
  await avanza(1100);
  verifica("RICARICA ricollegato da poco: aspetta 10 s", pagina.ricariche === 0, pagina.ricariche);
  await avanza(10000);
  verifica("RICARICA ricollegato da 10 s: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Home Assistant che si sta avviando: l'indice non avrebbe ancora i moduli di tutte le integrazioni.
  await apri();
  radiceHA.hass = { ...radiceHA.hass, config: { state: "STARTING" } };
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(70000);
  verifica("RICARICA Home Assistant in avvio: niente", pagina.ricariche === 0, pagina.ricariche);
  radiceHA.hass = { ...radiceHA.hass, config: { state: "RUNNING" } };
  await avanza(1100);
  verifica("RICARICA avviato da poco: aspetta 10 s", pagina.ricariche === 0, pagina.ricariche);
  await avanza(10000);
  verifica("RICARICA avviato da 10 s: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  await apri();
  radiceHA.hass = { ...radiceHA.hass, config: {} };
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(61000);
  verifica("RICARICA frontend senza lo stato di avvio: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Ritorno in primo piano dopo 90 s da nascosta, coi giri regolari (niente buio, stati
  // riconfermati da nascosta): conta come un tocco, la ricarica aspetta un minuto. Distingue il
  // tocco segnato al ritorno da uno segnato quando la pagina si nasconde.
  await apri();
  await avanza(65000);
  visibilita(true);
  fotografiaNuova({});
  await avanza(90000);
  visibilita(false);
  await cambiaMappa({ guardiano_v: "2.12.1" });
  await avanza(1100);
  verifica("RICARICA appena tornata in primo piano: niente", pagina.ricariche === 0, pagina.ricariche);
  await avanza(10000);
  verifica("RICARICA in primo piano da 10 s: niente (il ritorno conta come un tocco)", pagina.ricariche === 0,
    pagina.ricariche);
  await avanza(50000);
  verifica("RICARICA in primo piano da un minuto: si ricarica", pagina.ricariche === 1, pagina.ricariche);
  // Risveglio da un'ora di sonno.
  for (const conVisibilita of [true, false]) {
    const come = conVisibilita ? "" : " (senza visibilitychange)";
    await apri();
    await avanza(65000);
    if (conVisibilita) visibilita(true);
    congela(3600000);
    if (conVisibilita) visibilita(false);
    // Gli stati in mano sono di prima del buio: anche se dicessero «versione nuova», si aspetta.
    radiceHA.hass.states[MAPPA].attributes.guardiano_v = "2.12.1";
    await avanza(3000);
    verifica(`RICARICA risveglio con gli stati di prima${come}: niente`, pagina.ricariche === 0, pagina.ricariche);
    fotografiaNuova({});
    await avanza(1100);
    verifica(`RICARICA fotografia nuova dopo il risveglio${come}: niente`, pagina.ricariche === 0,
      pagina.ricariche);
    await avanza(10000);
    verifica(`RICARICA 10 s dopo la fotografia nuova${come}: niente (il risveglio conta come un tocco)`,
      pagina.ricariche === 0, pagina.ricariche);
    await avanza(50000);
    verifica(`RICARICA un minuto dopo la fotografia nuova${come}: si ricarica`, pagina.ricariche === 1,
      pagina.ricariche);
  }

  delete contesto.location;
  delete contesto.sessionStorage;
  delete contesto.document.getElementsByTagName;
  delete contesto.document.getElementById;
}

prove().then(() => {
  console.log(`\n${fatte} verifiche`);
  if (guai.length === 0) {
    console.log("tutto a posto");
    return;
  }
  console.log(`\n${guai.length} FALLITE:`);
  guai.forEach((g) => console.log("  - " + g));
  process.exitCode = 1;
}).catch((errore) => {
  console.error("\nIl banco e' morto con un'eccezione:");
  console.error(errore);
  process.exitCode = 1;
});
