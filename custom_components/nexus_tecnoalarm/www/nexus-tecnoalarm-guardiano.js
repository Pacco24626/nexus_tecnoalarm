/**
 * Guardiano del preallarme — Nexus Tecnoalarm
 *
 * Fa comparire il tastierino di disinserimento quando qualcuno entra, sui soli
 * dispositivi abilitati e sopra qualunque pagina. Su un dispositivo non
 * abilitato non mostra niente, non suona niente e non carica la scheda.
 *
 * Dalla 2.12.0 sugli stessi dispositivi fa anche suonare la pagina: tempo di
 * ingresso e allarme, ognuno col suo suono, finche' durano. In Accesso
 * Guidato iOS non fa suonare le notifiche: vedi «Suoneria in pagina» piu' sotto
 * e il «Suonatore comune Nexus», condiviso col videocitofono.
 *
 * Sempre dalla 2.12.0, dopo un aggiornamento dell'integrazione una pagina
 * sempre aperta si ricarica da sola, a riposo, per prendere il guardiano
 * nuovo: vedi «Ricarica dopo un aggiornamento» piu' sotto.
 *
 * PERCHE' E' UN FILE A SE'
 *
 * Una scheda Lovelace esiste solo mentre la sua vista e' a schermo: se il
 * tablet sta mostrando Clima, non c'e' nessuno che possa aprire niente. Serve
 * quindi codice presente su OGNI pagina, e l'unico modo e' farlo caricare da
 * Home Assistant come modulo del frontend (`add_extra_js_url`), perche' le
 * risorse Lovelace le carica il pannello Lovelace e dalla 2026.10 la pagina
 * iniziale non e' una plancia.
 *
 * Ma un modulo del frontend viene eseguito PRIMA che il frontend installi il
 * suo registro «scoped» degli elementi personalizzati, che SOSTITUISCE
 * `window.customElements`. Una card registrata li' finisce nel registro
 * nativo, e Lovelace — che interroga quello nuovo — risponde «Custom element
 * doesn't exist». E' successo davvero, il 10/10/2026, mettendo la scheda
 * intera fra i moduli del frontend.
 *
 * Da qui la divisione: **questo file non definisce nessun elemento**, quindi
 * puo' essere caricato prestissimo senza danno; la scheda la si carica a
 * richiesta, quando serve davvero, e a quel punto il frontend e' in piedi da
 * un pezzo e la registrazione finisce nel registro giusto.
 */

const CHIAVE_DISPOSITIVO = "nexus_tecnoalarm_dispositivo";
const NOME_SCHEDA = "nexus-tecnoalarm-allarme";
const FILE_GUARDIANO = "nexus-tecnoalarm-guardiano.js";
const FILE_SCHEDA = "nexus-tecnoalarm-allarme.js";
const BASE_PREDEFINITA = "/nexus_tecnoalarm_local/";
const ATTESA_FRONTEND_MS = 2000;
// Suoneria in pagina (dalla 2.12.0): priorita' nel suonatore comune (la targa del videocitofono
// e' 20, il fuoriporta 10) e giro di controllo.
const PRIO_ALLARME = 40;
const PRIO_INGRESSO = 30;
const GIRO_SUONO_MS = 1000;
// Giro della suoneria saltato per piu' di cosi': la pagina era congelata (vedi addormenta).
const BUIO_MS = 3 * GIRO_SUONO_MS;
// Ricarica dopo un aggiornamento (dalla 2.12.0): chiave della pagina (una volta per versione),
// tempo senza tocchi e quiete dopo un momento di passaggio (risveglio, riconnessione, avvio di
// Home Assistant) prima di ricaricare, pannelli dove si puo' ricaricare (le plance e la
// Panoramica coi suoi riepiloghi).
const CHIAVE_RICARICA = "nexus_tecnoalarm_ricarica";
const RIPOSO_TOCCO_MS = 60000;
const RIPOSO_PASSAGGIO_MS = 10000;
const PANNELLI_RICARICABILI = new Set(["lovelace", "home", "light", "security", "climate", "maintenance"]);

/** L'identita' di questo dispositivo, o null. Non lancia mai. */
function identitaDispositivo() {
  try {
    const grezzo = window.localStorage.getItem(CHIAVE_DISPOSITIVO);
    const voce = grezzo ? JSON.parse(grezzo) : null;
    return voce && typeof voce.id === "string" ? voce : null;
  } catch (errore) {
    // Finestra anonima, dati del sito bloccati: si vive senza.
    return null;
  }
}

/** Questo dispositivo e' fra quelli abilitati sulla mappa? */
function abilitatoQui(mappa) {
  const identita = identitaDispositivo();
  if (!identita) return false;
  const elenco = Array.isArray(mappa.dispositivi_preallarme) ? mappa.dispositivi_preallarme : [];
  return elenco.includes(identita.id);
}

function hassCorrente() {
  // Oggetto interno del frontend, non interfaccia pubblica: un aggiornamento
  // di Home Assistant puo' spostarlo. Se non c'e', il guardiano tace.
  const radice = document.querySelector("home-assistant");
  return (radice && radice.hass) || null;
}

function mappaDa(hass) {
  for (const id of Object.keys(hass.states)) {
    const stato = hass.states[id];
    if (stato.attributes && stato.attributes.ruolo === "mappa_allarme") return stato;
  }
  return null;
}

/**
 * L'indirizzo della scheda, con la stessa versione nell'URL che ha questo
 * file. Deve combaciare con quello della risorsa Lovelace: a parita' di URL il
 * browser esegue il modulo una volta sola, e dove la plancia l'ha gia'
 * caricato non si duplica niente.
 *
 * Si legge dal proprio tag `<script>` e non da `import.meta`, che e' sintassi
 * valida solo dentro un modulo e renderebbe il file illeggibile ai banchi.
 */
function indirizzoScheda() {
  const mio = document.querySelector(`script[src*="${FILE_GUARDIANO}"]`);
  const base = mio && mio.src ? mio.src : BASE_PREDEFINITA + FILE_GUARDIANO;
  return base.replace(FILE_GUARDIANO, FILE_SCHEDA);
}

/** Carica la scheda se non c'e' gia'. Vero se alla fine l'elemento esiste. */
async function caricaScheda() {
  if (window.customElements.get(NOME_SCHEDA)) return true;
  try {
    await import(indirizzoScheda());
    await window.customElements.whenDefined(NOME_SCHEDA);
  } catch (errore) {
    console.error("nexus-tecnoalarm: scheda non caricata", errore);
    return false;
  }
  return Boolean(window.customElements.get(NOME_SCHEDA));
}

/**
 * La versione con cui questa pagina ha caricato il guardiano: il «v» dell'indirizzo che Home
 * Assistant ha messo nella pagina (`import("...?v=...")` in uno script, o il src di un tag
 * `<script>`). Null se non si trova. Non lancia mai.
 */
function versioneCaricata(percorso) {
  try {
    const tutti = document.getElementsByTagName("script");
    for (let i = 0; i < tutti.length; i++) {
      const testo = tutti[i].src || tutti[i].textContent || "";
      const k = testo.indexOf(`${percorso}?v=`);
      if (k < 0) continue;
      const m = /^[^"'`\s)&#]+/.exec(testo.slice(k + percorso.length + 3));
      if (m) return m[0];
    }
  } catch (errore) {
    // Pagina senza script leggibili: niente ricarica.
  }
  return null;
}

/** Il fuoco e' dentro un riquadro esterno (iframe), anche dentro gli shadow root. */
function fuocoInRiquadro() {
  let a = document.activeElement;
  for (let n = 0; a && a.shadowRoot && a.shadowRoot.activeElement && n < 64; n++) a = a.shadowRoot.activeElement;
  return Boolean(a && a.tagName === "IFRAME");
}

/**
 * Una pagina che si puo' ricaricare: una plancia o la Panoramica (pannelli «lovelace» e «home»
 * coi suoi riepiloghi), non in modifica, senza una finestra di Home Assistant aperta, senza il
 * fuoco in un riquadro esterno (iframe, dove i tocchi non si vedono). Altrove (impostazioni,
 * strumenti, componenti aggiuntivi e i loro pannelli, registri, pannelli personalizzati) ci
 * puo' essere lavoro non salvato.
 */
function paginaRicaricabile(hass) {
  const pannello = hass.panels && hass.panelUrl ? hass.panels[hass.panelUrl] : null;
  if (!pannello || !PANNELLI_RICARICABILI.has(pannello.component_name)) return false;
  const luogo = window.location;
  if (!luogo || /[?&]edit=1(&|$)/.test(String(luogo.search || ""))) return false;
  // Finestra di Home Assistant aperta (impostazioni di un'entita' o di un'area, «Modifica
  // Panoramica», vista di un'entita'): il suo gestore la segna nella history della pagina.
  const stato = window.history ? window.history.state : null;
  if (stato && stato.dialog) return false;
  return !fuocoInRiquadro();
}

/**
 * Suoni in corso o in attesa (anche del videocitofono) o videocitofono Nexus occupato: dalla
 * 0.3.16 lo dice lui (chiamata, conversazione anche dalla card, suonata recente, plancia o
 * riquadro aperti); con le versioni prima si vedono solo la sua plancia o il riquadro del
 * fuoriporta aperti (lo stesso elemento).
 */
function altriAlLavoro() {
  const S = window.__nexusSuonatore;
  if (S && typeof S.occupato === "function" && S.occupato()) return true;
  if (typeof window.__nexusVdcOccupato === "function" && window.__nexusVdcOccupato()) return true;
  return Boolean(typeof document.getElementById === "function" &&
    document.getElementById("nexus-vdc-overlay"));
}

// ====================== Suonatore comune Nexus (v2) ======================
// STESSO BLOCCO nel guardiano di Nexus Videocitofono e in quello di Nexus Tecnoalarm: va tenuto
// identico nei due file. Il primo che si carica crea il suonatore su window, l'altro lo riusa;
// una versione piu' nuova sostituisce la vecchia (chi lo usa lo richiede a ogni giro, mai una
// copia tenuta da parte). Un solo suono alla volta: ogni fonte chiede il suo con una priorita'
// (allarme 40, tempo di ingresso 30, targa 20, fuoriporta 10) e suona la richiesta piu' alta.
// Il suono a ripetizione dura finche' la fonte non lo lascia; quello da suonare un numero di
// volte (una, due...) si toglie da solo dopo l'ultima, se la fonte lo lascia, se un suono piu'
// importante lo interrompe, o se resta fermo oltre la sua attesa (8 s se la fonte non ne da'
// un'altra): fino ad allora, se fermo, si riprova come quello a ripetizione.
// iPad con la Companion: serve «WKWebView Media Playback» con Audio spento (Impostazioni ->
// Debug, 10 tocchi sulla casetta in fondo, poi chiusura forzata dell'app). Senza, iOS rifiuta
// play() senza un tocco: compare in basso l'avviso «Suono bloccato» e toccandolo il suono parte.
// A pagina nascosta un rifiuto non conta come blocco (Safari non fa partire un suono da nascosta
// senza un tocco): si riprova, e al ritorno in primo piano riparte.
// Un play() riuscito a pagina nascosta non garantisce che si senta: al ritorno in primo piano il
// suono a ripetizione riparte (quello a volte, se iOS l'ha fermato), e ogni 3 s si riprova se
// risulta fermo.
function nexusSuonatore() {
  var VER = 2; // 2: occupato()
  var vec = window.__nexusSuonatore;
  if (vec && vec.ver >= VER) return vec;
  var S = { ver: VER };
  var richieste = {}; // fonte -> { fonte, url, prio, loop, id, volte, fatte, scade, seq }
  var fatti = {}; // fonte -> id dell'ultimo suono «a volte» gia' preso in carico
  var audio = null, src = null, corrente = null, bloccato = false, avviso = null;
  var prossimoTentativo = 0, seq = 0;
  var RIPROVA_MS = 3000, DOPO_ERRORE_MS = 15000, UNA_VOLTA_MAX_MS = 8000;
  function mostraAvviso(si) {
    if (!si) { if (avviso) { try { avviso.remove(); } catch (e) {} avviso = null; } return; }
    if (avviso || !document.body) return;
    // Sopra tutto (anche la plancia del videocitofono) e toccabile: il tocco resta suo, non
    // arriva alla pagina sotto (lo sfondo della plancia, toccato, la chiuderebbe).
    avviso = document.createElement("div");
    avviso.id = "nexus-suonatore-avviso";
    avviso.textContent = "\uD83D\uDD07 Suono bloccato: tocca qui per attivarlo";
    avviso.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);" +
      "z-index:2147483600;background:#DE4A51;color:#fff;padding:14px 20px;border-radius:24px;" +
      "font:600 16px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35);" +
      "cursor:pointer;white-space:nowrap";
    document.body.appendChild(avviso);
  }
  function elemento() {
    if (audio) return audio;
    audio = new Audio();
    audio.preload = "auto";
    audio.addEventListener("ended", function () {
      var r = corrente;
      if (!r || r.loop) return;
      r.fatte += 1;
      if (r.fatte < r.volte && richieste[r.fonte] === r) { suona(r); return; } // giro successivo
      if (richieste[r.fonte] === r) delete richieste[r.fonte];
      corrente = null;
      scegli();
    });
    audio.addEventListener("error", function () {
      // File mancante o illeggibile (anche solo per un attimo, rete appena tornata): si riprova
      // piu' di rado, non una richiesta ogni 3 s. Quello a volte, finita la sua attesa, si toglie.
      if (corrente) prossimoTentativo = Date.now() + DOPO_ERRORE_MS;
      // Il browser dopo l'errore lascia paused falso: senza questo il suono muto risulterebbe
      // in corso (niente riprova, niente scadenza, chi e' in coda aspetterebbe per sempre).
      try { audio.pause(); } catch (e) {}
    });
    return audio;
  }
  function suona(r) {
    var a = elemento();
    prossimoTentativo = Date.now() + RIPROVA_MS;
    try {
      // Dopo un errore (file che mancava) l'elemento non riprova da solo: si ricarica.
      if (src !== r.url || a.error) { a.src = r.url; src = r.url; }
      a.loop = !!r.loop;
      try { a.currentTime = 0; } catch (e) {}
      var p = a.play();
      if (p && typeof p.then === "function") {
        p.then(function () {
          if (corrente === r) { bloccato = false; mostraAvviso(false); }
        }, function (err) {
          if (corrente !== r) return;
          if (err && err.name === "NotAllowedError" && !document.hidden) { bloccato = true; mostraAvviso(true); }
          // File che non si legge: il permesso c'era (il browser lo guarda prima della sorgente),
          // l'avviso manderebbe a cercare la causa sbagliata. AbortError (pause, cambio di file)
          // non dice niente sul permesso.
          else if (err && err.name === "NotSupportedError") { bloccato = false; mostraAvviso(false); }
        });
      }
    } catch (e) {}
  }
  function ferma() {
    if (audio) { try { audio.pause(); } catch (e) {} }
    corrente = null; bloccato = false; mostraAvviso(false);
  }
  function fermo() { return !audio || audio.paused; }
  function scegli() {
    var now = Date.now(), best = null, f, r;
    for (f in richieste) {
      r = richieste[f];
      // In coda dietro un suono a volte che sta suonando davvero (il fuoriporta dietro il
      // campanello della targa): aspetta che finisca, anche oltre la sua attesa.
      if (!r.loop && r !== corrente && corrente && !corrente.loop && !bloccato && !fermo() &&
          r.scade < now + RIPROVA_MS) r.scade = now + RIPROVA_MS;
      // Suono a volte fermo oltre la sua attesa (mai partito, bloccato da iOS, fermato a meta'
      // o file mancante) si toglie: un tocco dopo farebbe suonare un campanello ormai vecchio.
      // Quello che sta suonando arriva in fondo.
      if (!r.loop && now > r.scade && (r !== corrente || bloccato || fermo())) { delete richieste[f]; continue; }
      if (!best || r.prio > best.prio || (r.prio === best.prio && r.seq > best.seq)) best = r;
    }
    if (!best) { if (corrente) ferma(); return; }
    if (best !== corrente) {
      // Un suono a volte interrotto non riprende dopo (sarebbe un campanello fuori tempo).
      if (corrente && !corrente.loop && richieste[corrente.fonte] === corrente) delete richieste[corrente.fonte];
      corrente = best;
      suona(best);
      return;
    }
    // Stessa richiesta ferma (pagina sospesa da iOS, file che mancava) si riprova; se iOS l'ha
    // bloccato si aspetta un tocco, inutile riprovare a vuoto.
    if (!bloccato && fermo() && now >= prossimoTentativo) suona(best);
  }
  // Suono a ripetizione: chiamata a ogni giro finche' serve (idempotente).
  S.chiedi = function (fonte, url, prio) {
    if (!url) { S.lascia(fonte); return; }
    var r = richieste[fonte];
    if (!r || !r.loop || r.url !== url || r.prio !== prio) {
      richieste[fonte] = { fonte: fonte, url: url, prio: prio, loop: true, seq: ++seq };
    }
    scegli();
  };
  // Suono da fare `volte` volte di fila: lo stesso id della stessa fonte non risuona (si puo'
  // chiamare a ogni giro). Un id nuovo ricomincia da capo. `attesaMs`: fin quando, se fermo, si
  // riprova (predefinita 8 s); la fonte che lo lascia quando non serve piu' puo' darne di piu'.
  S.suonaVolte = function (fonte, url, prio, id, volte, attesaMs) {
    if (!url || fatti[fonte] === id) return;
    fatti[fonte] = id;
    richieste[fonte] = { fonte: fonte, url: url, prio: prio, loop: false, id: id,
      volte: Math.max(1, Math.floor(volte) || 1), fatte: 0,
      scade: Date.now() + (attesaMs > 0 ? attesaMs : UNA_VOLTA_MAX_MS), seq: ++seq };
    if (corrente && corrente.fonte === fonte) corrente = null; // suonata nuova: riparte da capo
    scegli();
  };
  S.unaVolta = function (fonte, url, prio, id) { S.suonaVolte(fonte, url, prio, id, 1); };
  S.lascia = function (fonte) {
    if (!richieste[fonte]) return;
    delete richieste[fonte];
    scegli();
  };
  S.spegni = function () { richieste = {}; ferma(); };
  // Un suono in corso o in attesa? (la ricarica della pagina dopo un aggiornamento aspetta)
  S.occupato = function () { return Object.keys(richieste).length > 0; };
  // Tocco con l'audio bloccato da iOS: dentro il gesto play() e' permesso. Prima si toglie un
  // «una volta» scaduto; se l'elemento e' gia' partito (tocco precedente) non si ricomincia.
  function gesto() {
    if (!bloccato) return;
    scegli();
    if (bloccato && corrente && audio && audio.paused) suona(corrente);
  }
  // Pagina tornata in primo piano: il suono a ripetizione riparte anche se risultava in corso;
  // quello a volte solo se iOS l'ha fermato ed e' ancora nella sua attesa (giro da capo).
  function visibile() {
    if (document.hidden || !corrente || bloccato) return;
    if (corrente.loop || (fermo() && Date.now() <= corrente.scade)) suona(corrente);
  }
  // Giro proprio: scadenze e riprese non dipendono da quando le fonti chiamano.
  var timer = setInterval(scegli, 1000);
  document.addEventListener("pointerdown", gesto, true);
  document.addEventListener("touchend", gesto, true);
  document.addEventListener("click", gesto, true);
  document.addEventListener("visibilitychange", visibile);
  // Sostituito da una versione piu' nuova: si ferma e toglie i suoi ascoltatori.
  S.ritira = function () {
    clearInterval(timer);
    document.removeEventListener("pointerdown", gesto, true);
    document.removeEventListener("touchend", gesto, true);
    document.removeEventListener("click", gesto, true);
    document.removeEventListener("visibilitychange", visibile);
    S.spegni();
    if (audio) { try { audio.removeAttribute("src"); audio.load(); } catch (e) {} }
  };
  if (vec) { try { (vec.ritira || vec.spegni)(); } catch (e) {} } // le fonti richiedono al giro dopo
  window.__nexusSuonatore = S;
  return S;
}
// ==================== fine Suonatore comune Nexus (v2) ====================

function avviaGuardiano() {
  if (window.__nexusTecnoalarmGuardiano) return;
  window.__nexusTecnoalarmGuardiano = true;

  let montata = null;      // la scheda «solo dialogo», mentre e' in pagina
  let episodio = null;     // l'entita' del programma per cui si e' gia' aperto
  let inCarico = false;    // caricamento in corso: non partirne un secondo
  let disiscrivi = null;

  // --- Suoneria in pagina ----------------------------------------------------
  // Sui soli dispositivi dove si apre il tastierino automatico (stessi cancelli: funzione accesa
  // e dispositivo abilitato), perche' in Accesso Guidato iOS non fa suonare le notifiche.
  // - Tempo di ingresso (`pending`, solo dove il gateway lo distingue dall'uscita): il suono del
  //   tempo di ingresso, a ripetizione, finche' il programma e' in `pending`.
  // - Allarme (`triggered`): il suono d'allarme, a ripetizione, finche' il programma e' in
  //   `triggered`. Prende il posto del tempo di ingresso.
  // Il suono SEGUE LO STATO (scelta del 20/12/2026): smette al disinserimento e anche a
  // fine ciclo, quando la centrale torna inserita da sola. Niente ricordo di «stavo suonando»:
  // una pagina congelata dallo standby, o ricaricata, al risveglio vede solo lo stato di adesso
  // (un ricordo avrebbe suonato all'infinito dopo un disinserimento e reinserimento non visti).
  // Un programma che sparisce per un momento (`unavailable`/`unknown`) non ferma niente.
  // Chiudere il tastierino non zittisce. Si valuta a ogni cambio di stato e ogni secondo: un
  // evento puo' arrivare prima che il frontend abbia aggiornato i suoi stati.
  const inIngresso = new Set();
  const inAllarme = new Set();
  let suonoChiesto = false;
  let idMappa = null;

  const mappaSuono = (hass) => {
    const nota = idMappa && hass.states[idMappa];
    if (nota && nota.attributes && nota.attributes.ruolo === "mappa_allarme") return nota;
    const trovata = mappaDa(hass);
    idMappa = trovata ? trovata.entity_id : null;
    return trovata;
  };

  // Risveglio dopo un buio (schermo spento e pagina congelata da iOS, scheda in secondo piano):
  // gli stati che il frontend ha in mano possono essere di prima del buio. Si lascia ogni suono
  // e si aspetta la prova che siano aggiornati: senza, un allarme finito mentre l'iPad dormiva
  // suonerebbe finche' la pagina non si ricollega, e per sempre se Home Assistant non risponde.
  // Prove:
  // - la risposta a un ping: i messaggi arrivano in ordine, e quando torna il pong gli eventi
  //   persi (se il collegamento e' vivo) sono gia' arrivati. Non vale un pong che ha attraversato
  //   un buio: letto al risveglio, verrebbe prima degli eventi persi;
  // - una fotografia nuova (oggetto degli stati diverso) dopo una riconnessione («ready» visto
  //   dopo il buio): viene dalla sottoscrizione nuova.
  // Una fotografia nuova senza riconnessione da sola non basta: possono essere messaggi rimasti
  // in coda durante il buio, consegnati al risveglio prima della chiusura del collegamento. Fa
  // partire un ping, e vale il pong. Un collegamento morto non risponde: vale la riconnessione.
  let ultimoGiro = 0;
  let statiAlBuio = null;
  let giroPong = 0;
  let riconnesso = false;   // «ready» della connessione visto dopo il buio
  let pingDopoMsg = false;  // ping gia' chiesto per una fotografia nuova di questo buio
  let connAscoltata = null;
  // Chiede un ping; vero se e' partito. Anche da nascosta: un pong che attraversa un buio (pagina
  // congelata subito dopo il ping) non vale, lo scarta il controllo del buio qui sotto.
  const provaFresca = () => {
    const h = hassCorrente();
    const conn = h && h.connection;
    if (!statiAlBuio || !conn || typeof conn.ping !== "function" || h.connected === false) return false;
    const mio = ++giroPong;
    let caduto = false;
    const giu = () => { caduto = true; };
    try { conn.addEventListener("disconnected", giu); } catch (errore) { /* niente */ }
    let risposta;
    try { risposta = conn.ping(); } catch (errore) { risposta = null; }
    if (!risposta || typeof risposta.then !== "function") {
      try { conn.removeEventListener("disconnected", giu); } catch (errore) { /* niente */ }
      return false;
    }
    risposta.then(() => {
      try { conn.removeEventListener("disconnected", giu); } catch (errore) { /* niente */ }
      // Pagina nascosta o buio nuovo nel frattempo: addormenta ha gia' cambiato giroPong.
      if (mio !== giroPong || !statiAlBuio) return;
      // Collegamento caduto, o un buio fra il ping e il pong: non vale. Il giro che segue il buio
      // ne chiede un altro; la chiusura rifiuta il ping (sotto).
      if (caduto || buio()) return;
      statiAlBuio = null;
      try { valutaSuono(); } catch (errore) { console.error("nexus-tecnoalarm: suoneria", errore); }
    }, () => {
      try { conn.removeEventListener("disconnected", giu); } catch (errore) { /* niente */ }
      if (mio === giroPong) pingDopoMsg = false;
    });
    return true;
  };
  const addormenta = () => {
    giroPong++; // un pong gia' in viaggio e' di prima: non vale
    riconnesso = false;
    pingDopoMsg = false;
    const h = hassCorrente();
    statiAlBuio = (h && h.states) || {};
    const conn = h && h.connection;
    if (conn && conn !== connAscoltata && typeof conn.addEventListener === "function") {
      connAscoltata = conn;
      try {
        conn.addEventListener("ready", () => {
          if (!statiAlBuio) return;
          // Ricollegato: gli stati di adesso possono essere ancora i vecchi, la prossima
          // fotografia arriva dalla sottoscrizione nuova.
          riconnesso = true;
          const h2 = hassCorrente();
          statiAlBuio = (h2 && h2.states) || {};
        });
      } catch (errore) { /* niente */ }
    }
    if (suonoChiesto) {
      const S = nexusSuonatore();
      S.lascia("tecno_allarme");
      S.lascia("tecno_ingresso");
    }
    inAllarme.clear();
    inIngresso.clear();
    suonoChiesto = false;
    provaFresca();
  };
  const buio = () => ultimoGiro > 0 && Date.now() - ultimoGiro > BUIO_MS;
  document.addEventListener("visibilitychange", () => {
    // Da nascosta il ping si chiede subito: se la pagina viene congelata prima del pong, al
    // risveglio quel pong non vale (buio fra ping e pong). Senza, un allarme in corso tacerebbe
    // su una scheda nascosta finche' non cambia un'entita' qualsiasi.
    if (document.hidden || buio()) addormenta();
    else provaFresca(); // scheda nascosta per poco: gli stati in mano vanno confermati
    // Il buio l'ha appena visto questo ascoltatore: il giro (o un evento) che arriva subito
    // dopo non deve rifarlo, inghiottendo come «vecchia» la fotografia nuova.
    if (!document.hidden) ultimoGiro = Date.now();
  });

  // I suoni dell'ultima mappa vista: servono se la mappa sparisce mentre suona.
  let ultimiSuoni = null;
  const chiediSuoni = (suoni) => {
    const serve = inAllarme.size > 0 || inIngresso.size > 0;
    // Dove non c'e' mai stato niente da suonare il suonatore non si crea nemmeno.
    if (!serve && !suonoChiesto) return;
    const S = nexusSuonatore();
    if (inAllarme.size) S.chiedi("tecno_allarme", suoni.allarme, PRIO_ALLARME);
    else S.lascia("tecno_allarme");
    // Con tutti e due vince l'allarme (priorita'); disinserito quello, torna l'ingresso dell'altro.
    if (inIngresso.size) S.chiedi("tecno_ingresso", suoni.ingresso, PRIO_INGRESSO);
    else S.lascia("tecno_ingresso");
    suonoChiesto = serve;
  };
  const valutaSuono = () => {
    const hass = hassCorrente();
    if (!hass || !hass.states) return;
    if (statiAlBuio) {
      if (hass.states === statiAlBuio || hass.connected === false) return;
      if (!riconnesso) {
        if (pingDopoMsg) return; // ping gia' in viaggio: si aspetta il pong
        pingDopoMsg = true;
        if (provaFresca()) return;
        // Niente ping da chiedere (frontend molto vecchio): vale la fotografia.
      }
      statiAlBuio = null;
    }
    // Lo stato di un programma decide il suono: allarme, ingresso, oppure niente.
    const segui = (id, v, distinto) => {
      if (v === "triggered") {
        inAllarme.add(id);
        inIngresso.delete(id);
      } else if (v === "pending") {
        inAllarme.delete(id);
        if (distinto) inIngresso.add(id);
        else inIngresso.delete(id); // gateway vecchio: potrebbe essere l'uscita
      } else if (v !== null && v !== "unavailable" && v !== "unknown") {
        // disarmed, armed_*, arming...: disinserito o fine ciclo, il suono finisce.
        inAllarme.delete(id);
        inIngresso.delete(id);
      }
    };
    const mappa = mappaSuono(hass);
    if (!mappa) {
      // Mappa assente (integrazione che si ricarica, disattivata o tolta): niente programmi
      // nuovi, ma quelli che stanno gia' suonando, entita' MQTT che restano, continuano a seguire
      // il loro stato, coi suoni dell'ultima mappa vista (dall'ingresso all'allarme, o la fine).
      if (!suonoChiesto || !ultimiSuoni) return;
      for (const id of new Set([...inAllarme, ...inIngresso])) {
        const s = hass.states[id];
        segui(id, s ? s.state : null, ultimiSuoni.distinto);
      }
      chiediSuoni(ultimiSuoni);
      return;
    }
    const att = mappa.attributes || {};
    ultimiSuoni = {
      allarme: att.suono_allarme, ingresso: att.suono_ingresso, distinto: !!att.ingresso_distinto,
    };
    if (!att.tastierino_preallarme || !abilitatoQui(att)) {
      inIngresso.clear();
      inAllarme.clear();
    } else {
      const visti = new Set();
      for (const p of Array.isArray(att.programmi) ? att.programmi : []) {
        const id = p && p.entity_id;
        if (!id) continue;
        visti.add(id);
        const s = hass.states[id];
        segui(id, s ? s.state : null, ultimiSuoni.distinto);
      }
      // Un programma tolto dalla mappa non tiene acceso niente.
      for (const id of [...inIngresso]) if (!visti.has(id)) inIngresso.delete(id);
      for (const id of [...inAllarme]) if (!visti.has(id)) inAllarme.delete(id);
    }
    chiediSuoni(ultimiSuoni);
  };

  // --- Ricarica dopo un aggiornamento ----------------------------------------
  // Una pagina sempre aperta (tablet a muro) continua a usare il guardiano con cui si e' aperta:
  // dopo un aggiornamento dell'integrazione si ricarica da sola, per prendere quello nuovo. La
  // versione di questa pagina e' quella del suo indirizzo (versioneCaricata), quella attuale la
  // dice la mappa (`guardiano_v`). Una volta per versione (sessionStorage: se la pagina ricaricata
  // avesse ancora il guardiano vecchio, niente giri a vuoto), solo dove si apre il tastierino
  // automatico e solo a riposo: stati confermati dopo un buio, nessun programma in ingresso o in
  // allarme (quindi tastierino chiuso e niente suoni dell'allarme), nessun suono del videocitofono
  // ne' videocitofono occupato, nessun tocco nell'ultimo minuto (tempo di parete: il sonno conta
  // come quiete; il risveglio conta come un tocco, perche' il tocco che sveglia lo schermo non
  // arriva alla pagina), Home Assistant avviato del tutto e collegato, e 10 s di quiete dopo ogni
  // momento di passaggio (buio, riconnessione, avvio): intanto il videocitofono decide una
  // suonata arrivata mentre la pagina dormiva. Solo nelle plance e nella Panoramica
  // (paginaRicaricabile).
  const miaVersione = versioneCaricata(BASE_PREDEFINITA + FILE_GUARDIANO);
  let ultimoTocco = Date.now(); // apertura della pagina: il primo minuto vale come un tocco
  let quieteDa = Date.now(); // ultimo momento di passaggio
  const segnaTocco = () => { ultimoTocco = Date.now(); };
  const passaggio = () => { quieteDa = Date.now(); };
  document.addEventListener("pointerdown", segnaTocco, true);
  document.addEventListener("keydown", segnaTocco, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) segnaTocco(); });
  const forseRicarica = () => {
    const hass = hassCorrente();
    const avvio = hass && hass.config && hass.config.state && hass.config.state !== "RUNNING";
    if (statiAlBuio || !hass || !hass.states || hass.connected === false || avvio) {
      passaggio();
      if (statiAlBuio) segnaTocco(); // risveglio, anche senza visibilitychange
      return;
    }
    if (!miaVersione || Date.now() - quieteDa < RIPOSO_PASSAGGIO_MS) return;
    const mappa = mappaSuono(hass);
    const att = (mappa && mappa.attributes) || {};
    const nuova = att.guardiano_v ? String(att.guardiano_v) : "";
    if (!nuova || nuova === miaVersione) return;
    if (!att.tastierino_preallarme || !abilitatoQui(att)) return;
    // Un programma in ingresso o in allarme: si aspetta. Copre tastierino e suoni dell'allarme
    // (il tastierino si apre e si suona solo allora), e il «pending» di un gateway vecchio.
    for (const p of Array.isArray(att.programmi) ? att.programmi : []) {
      const s = p && p.entity_id ? hass.states[p.entity_id] : null;
      if (s && (s.state === "pending" || s.state === "triggered")) return;
    }
    if (Date.now() - ultimoTocco < RIPOSO_TOCCO_MS) return;
    if (altriAlLavoro() || !paginaRicaricabile(hass)) return;
    try {
      const memoria = window.sessionStorage;
      if (memoria.getItem(CHIAVE_RICARICA) === nuova) return;
      memoria.setItem(CHIAVE_RICARICA, nuova);
      if (memoria.getItem(CHIAVE_RICARICA) !== nuova) return;
    } catch (errore) {
      return; // senza la memoria della pagina non si puo' evitare il giro a vuoto
    }
    window.location.reload();
  };

  const giroSuono = () => {
    // Giro saltato a lungo: pagina congelata (anche senza visibilitychange, in Accesso Guidato,
    // o con un giro che al risveglio arriva prima di visibilitychange) o, da nascosta, giri
    // rallentati. Gli stati in mano vanno riconfermati: il ping si puo' chiedere anche da
    // nascosta, perche' parte dopo il buio.
    if (buio()) addormenta();
    // Da nascosta col collegamento caduto (il frontend non si ricollega finche' la pagina non
    // torna visibile, e lo sospende da se' dopo 5 minuti): gli stati in mano non si aggiornano
    // piu', un suono non deve restare acceso. Torna con la riconnessione, se c'e' ancora.
    else if (document.hidden && suonoChiesto) {
      const h = hassCorrente();
      if (h && h.connected === false) addormenta();
    }
    ultimoGiro = Date.now();
    try { valutaSuono(); } catch (errore) { console.error("nexus-tecnoalarm: suoneria", errore); }
    try { forseRicarica(); } catch (errore) { console.error("nexus-tecnoalarm: ricarica", errore); }
  };
  window.setInterval(giroSuono, GIRO_SUONO_MS);

  const smonta = () => {
    if (!montata) return;
    const vecchia = montata;
    montata = null;
    vecchia.remove();
  };

  const monta = async (programma, mappa) => {
    if (!(await caricaScheda())) return;
    const hass = hassCorrente();
    if (!hass) return;
    // L'ingresso puo' essere finito mentre la scheda si caricava: aprire adesso
    // vorrebbe dire presentare un tastierino per un allarme che non c'e' piu'.
    const stato = hass.states[programma.entity_id];
    if (!stato || (stato.state !== "pending" && stato.state !== "triggered")) return;
    if (montata) return;

    const carta = document.createElement(NOME_SCHEDA);
    carta.setConfig({ entity: mappa.entity_id, solo_dialogo: true });
    document.body.appendChild(carta);
    carta.hass = hass;
    carta.addEventListener("nexus-dialogo-chiuso", smonta);
    montata = carta;
    carta._chiediDisinserimento(programma);
  };

  const guarda = () => {
    giroSuono();
    const hass = hassCorrente();
    if (!hass) return;
    const mappa = mappaDa(hass);
    if (!mappa) return;

    const programmi = mappa.attributes.programmi || [];
    const inCorso = programmi.find((p) => {
      const stato = hass.states[p.entity_id];
      // 'triggered' non chiude l'episodio: la sirena suona e il codice serve
      // ancora. Si chiude quando il programma torna a riposo.
      return stato && (stato.state === "pending" || stato.state === "triggered");
    });

    if (!inCorso) {
      // Fine dell'ingresso: via il tastierino, e si torna disponibili per la
      // prossima volta.
      episodio = null;
      smonta();
      return;
    }

    if (montata) {
      montata.hass = hass;
      return;
    }
    if (inCarico) return;
    // Chiuso a mano durante questo episodio: non si ripresenta addosso.
    if (episodio === inCorso.entity_id) return;
    if (!mappa.attributes.tastierino_preallarme) return;
    // Su un gateway precedente alla V0.8.59 'pending' e' il tempo d'USCITA: il
    // tastierino si aprirebbe a ogni inserimento, davanti a chi sta uscendo.
    if (!mappa.attributes.ingresso_distinto) return;
    if (!abilitatoQui(mappa.attributes)) return;

    episodio = inCorso.entity_id;
    inCarico = true;
    monta(inCorso, mappa)
      .catch((errore) => console.error("nexus-tecnoalarm: tastierino non aperto", errore))
      .then(() => { inCarico = false; });
  };

  const aggancia = () => {
    const hass = hassCorrente();
    if (!hass || !hass.connection) {
      window.setTimeout(aggancia, ATTESA_FRONTEND_MS);
      return;
    }
    if (disiscrivi) return;
    hass.connection
      .subscribeEvents(guarda, "state_changed")
      .then((stop) => { disiscrivi = stop; })
      .catch(() => { window.setTimeout(aggancia, ATTESA_FRONTEND_MS); });
    // Un ingresso puo' essere gia' in corso mentre la pagina si sveglia.
    guarda();
  };

  aggancia();
}

// Non fatale: un'eccezione qui non deve poter impedire il boot dell'interfaccia.
try {
  avviaGuardiano();
} catch (errore) {
  console.error("nexus-tecnoalarm: guardiano non avviato", errore);
}
