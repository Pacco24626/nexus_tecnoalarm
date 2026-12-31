<img src="icons/logo.png" alt="Nexus Tecnoalarm Keypad" width="360">

# Nexus Tecnoalarm Keypad

Centrale **Tecnoalarm** in Home Assistant, attraverso il gateway **Nexus-T**. Due schede
incluse:

- la **scheda allarme**, che mostra l'impianto intero — programmi, zone, telecomandi,
  memorie, registro eventi — e si costruisce da sola dalle entità che il gateway pubblica;
- la **tastiera virtuale**, con il display LCD, i LED diagnostici e i tasti.

Tutto si configura dall'interfaccia: niente `configuration.yaml`, niente risorse Lovelace
da registrare a mano.

## Requisiti

- Home Assistant **2024.12** o superiore.
- Gateway **Nexus-T** con la pubblicazione verso Home Assistant attiva: dalla **V0.7.1**
  per la tastiera, dalla **V0.8.59** per la scheda allarme completa. Con un gateway più
  vecchio non si rompe niente — vedi *[La versione del gateway](#la-versione-del-gateway)*.
- L'integrazione **MQTT** serve solo per i rifiuti del gateway. Senza, inserimento, zone e
  telecomandi funzionano lo stesso.
- **Un gateway per Home Assistant**: il gateway pubblica le entità con un identificativo
  fisso, e due gateway si sovrapporrebbero.

## Installazione

1. In **HACS** — da Home Assistant 2026.11 si chiama **Marketplace**, in *Impostazioni* — cerca **Nexus Tecnoalarm Keypad** e installala
2. **Riavvia Home Assistant**
3. **Impostazioni → Dispositivi e servizi → Aggiungi integrazione → Nexus Tecnoalarm Keypad**

> Per provare una versione non ancora pubblicata si può aggiungere questo repository a mano, come *repository personalizzato* di categoria **Integration**: `https://github.com/Pacco24626/nexus_tecnoalarm`

Una sola installazione: le schede le serve e le registra l'integrazione stessa.

### Aggiornare dalla 1.x

Tre passaggi, una volta sola:

1. **Togli il blocco `nexus_tecnoalarm:` da `configuration.yaml`**, altrimenti Home
   Assistant segnala un errore di configurazione all'avvio.
2. **Non toccare la risorsa Lovelace**: la gestisce l'integrazione. Se però avevi
   aggiunto a mano una copia della scheda sotto `/local/` o `/hacsfiles/`, quella va
   tolta dalle risorse della plancia — finché resta, il file viene caricato due volte e
   l'integrazione lo segnala nel registro.
3. **Aggiungi l'integrazione** e inserisci host, porta e token.

Le card già in dashboard **non vanno toccate**: l'entità mantiene lo stesso `unique_id`
della versione YAML.

> [!WARNING]
> **Se dopo l'aggiornamento l'interfaccia non si carica**, l'integrazione va rimossa dal
> filesystem, perché senza interfaccia non ci arrivi da HACS: cancella la cartella
> `custom_components/nexus_tecnoalarm` con File Editor, Samba o il terminale, e riavvia.

## Configurazione

| Campo | Default | Note |
|---|---|---|
| Nome | `Tecnoalarm` | nome del dispositivo |
| Host | — | IP locale o indirizzo Tailscale del gateway |
| Porta | `443` | |
| Token di sicurezza | — | campo password, dalla dashboard impostazioni del portale |
| Usa TLS (wss) | sì | tenere attivo con il proxy Caddy, **su qualunque porta** |
| Verifica il certificato | no | lasciare spento con il certificato auto-firmato interno |

La connessione viene provata **prima di salvare**, e i tre casi sono distinti: host
irraggiungibile, token rifiutato, tutto a posto.

Da **Configura** si regolano i parametri di comportamento:

| Campo | Default | Note |
|---|---|---|
| Aggancia solo con la card in vista | sì | spento, la tastiera resta sempre agganciata |
| Finestra di presenza della card | 15 s | |
| Intervallo del ping applicativo | 5 s | **massimo 10 s** |
| Attesa massima fra riconnessioni | 60 s | i tentativi partono da 5 s e raddoppiano |

Il tetto di 10 secondi sul ping non è arbitrario: il gateway rilascia la tastiera se non
riceve un ping entro 15 secondi. Oltre i 10 il display morirebbe a intermittenza.

## Entità

| Entità | Descrizione |
|---|---|
| `sensor.nexus_tecnoalarm_keypad` | Riga 1 del display come stato, tutto il payload negli attributi |
| `binary_sensor.<nome>_connessione_tastiera` | Stato del WebSocket verso il gateway |
| `sensor.<nome>_mappa_allarme` | Struttura dell'antifurto per la scheda allarme: programmi, zone e telecomandi in ordine di programmazione, guasti per dispositivo |

Il sensore del display diventa **non disponibile** quando il gateway non risponde: è ciò
che permette a un'automazione di distinguere «gateway giù» da «la centrale sta scrivendo
qualcosa». I suoi attributi sono esclusi dal recorder.

## Scheda allarme

```yaml
type: custom:nexus-tecnoalarm-allarme
entity: sensor.tecnoalarm_mappa_allarme
raggruppa: piano   # piano (predefinito) | area | nessuno
```

Cinque blocchi: **programmi** (stato e pulsante *Inserisci* / *Disinserisci* per riga),
**zone**, **telecomandi**, **memorie di allarme**, **registro eventi**. Un sesto,
**guasti**, compare solo quando c'è un guasto o una batteria bassa.

Non si elenca niente a mano: una zona aggiunta in programmazione compare da sola, e una
tolta sparisce.

### Le zone

Si parte dalla vista ***Da verificare***: le zone aperte, quelle con una segnalazione
anche se chiuse, e quelle che non rispondono. Il tasto *Tutte* le mostra tutte, e il
conteggio dice com'è messa: *tutte chiuse · 29 · 1 segnalata*.

Nella vista *Tutte* le zone sono raggruppate, e il raggruppamento lo decidono le **aree
di Home Assistant**: assegni ogni zona alla sua stanza dalla tabella delle entità, con la
selezione multipla, e la scheda si ordina da sé. L'opzione `raggruppa` sceglie come —
`piano` (predefinito), `area`, `nessuno` — ed è anche nell'editor visuale.

Finché nessuna zona ha un'area non compare nessuna intestazione. Le zone senza area
vanno in fondo, in un gruppo a parte.

### Il disinserimento

Si preme *Disinserisci* sulla riga del programma e **si apre una finestra** con lo
schermo del codice e i tasti; appena digitato il codice compaiono i pulsanti di conferma.
Sul telefono la finestra prende tutto lo schermo.

La scheda **non sa se il codice è giusto**: la risposta la dà il gateway quando esegue.
Se è sbagliato la finestra **resta aperta** con scritto *Codice errato*, così si ridigita
senza ricominciare. I programmi si disinseriscono uno alla volta, aspettando l'esito di
ciascuno.

### Le zone aperte e il rifiuto dell'inserimento

Sotto il nome di ogni programma compare in arancione quante zone sono aperte e quali
(**gateway V0.8.55 o successivo**). Due cose da sapere:

- **Quando non c'è scritto niente non vuol dire «tutto chiuso»**: la spia conta solo le
  zone istantanee del programma. Se la spia non risponde si legge *zone aperte: non noto*,
  mai una rassicurazione.
- **Il pulsante *Inserisci* resta premibile in ogni caso**: le zone aperte le esclude la
  centrale da sé al momento dell'inserimento.

Sul gateway si può però scegliere il **modo d'inserimento 4, «rifiuta se ci sono zone
aperte»**. In quel caso il rifiuto apre una finestra che dice quali zone sono aperte e
chiede *Annulla* o *Inserisci comunque*.

Se la zona non si può chiudere c'è l'interruttore **Consenti inserimento con zone
aperte**: acceso, il prossimo inserimento passa escludendo le aperte, e poi si spegne da
sé — vale cinque minuti o un inserimento, quello che viene prima.

> Quando non arriva nessun esito la scheda dice **«nessuna conferma dalla centrale»**, mai
> «non inserito»: sono due cose diverse.

### Per le automazioni

L'integrazione lancia l'evento `nexus_tecnoalarm_comando_rifiutato` ogni volta che il
gateway **non** esegue un comando — zone aperte, codice errato, qualunque motivo:

```yaml
triggers:
  - trigger: event
    event_type: nexus_tecnoalarm_comando_rifiutato
    event_data:
      esito: zone_aperte
actions:
  - action: tts.speak
    target:
      entity_id: tts.home_assistant_cloud
    data:
      media_player_entity_id: media_player.piano_terra
      message: >-
        {{ trigger.event.data.nome }} non inserito:
        {{ trigger.event.data.zone_aperte | join(', ') }}
```

Campi: `programma`, `nome`, `azione` (`ARM` / `DISARM`), `esito`, `ok`, `messaggio`,
`zone_aperte` (al massimo 25), `numeri`, `entity_id` del pannello e `ts`.

Dal gateway **V0.8.55** l'ultimo esito sta anche negli **attributi del pannello**
(`esito`, `ts`, e dalla V0.8.56 `ok` e `messaggio`), leggibili con `state_attr`. L'elenco
delle zone aperte però **non va letto lì**: la sua sede è il sensore *zone aperte* del
programma.

### Gli stati del programma

| stato | che cosa vuol dire |
|---|---|
| `disarmed` | disinserito |
| `arming` | tempo d'uscita, o fase di inserimento |
| `armed_away` | inserito |
| `armed_home` | **parzializzato** — inserito a metà |
| `pending` | **ingresso in corso** |
| `triggered` | è questo programma ad aver fatto scattare l'allarme |

`pending` e `triggered` arrivano **dalla V0.8.59**.

> [!IMPORTANT]
> **Chi scrive automazioni**: la domanda «è inserito?» **non** si risponde confrontando
> con il solo `armed_away`. Durante l'ingresso lo stato è `pending` e durante un allarme
> `triggered`: un controllo fatto male risponde «no, è disinserito» proprio mentre
> qualcuno sta entrando in casa. Vale `armed_away`, `armed_home`, `pending` o `triggered`.

### Le memorie di allarme

Spia e pulsante di azzeramento (**gateway V0.8.55 o successivo**). Il pulsante resta
premibile anche a spia spenta, perché la spia non copre tutto.

**Che cosa viene azzerato**: allarme di zona e di programma, batteria, rete elettrica,
codice o chiave falsa, collegamenti LAN e GSM. **Non** manomissione, errore e guasto, che
richiedono il codice installatore dalla tastiera della centrale. Gli eventi restano nel
registro.

L'esito non arriva dal gateway: alla pressione la scheda dice «comando inviato», e
aggiunge «memorie azzerate» solo se la spia era accesa e si spegne entro una quindicina
di secondi.

### I guasti e le batterie (dalla 2.13.0)

Una sezione a comparsa sotto i programmi (**gateway 0.8.86 o successivo**): non c'è finché
è tutto a posto, e compare con una riga per dispositivo quando qualcosa non va, per
esempio *Sirena bus 1 — Batteria bassa*. Copre la centrale, le sirene bus e radio, i
moduli di ingresso e le tastiere bus e radio, e il testo è quello che scrive il gateway
(batteria bassa, batteria KO, mancanza rete, guasto lampada, persa sul bus...).

I dispositivi non si elencano a mano: il gateway pubblica solo quelli presenti
nell'impianto, e uno tolto sparisce anche dalla scheda. Quello che la centrale segnala e
nessun dispositivo spiega, per esempio la corrente che manca prima che il gateway rilegga
la centrale, va in una riga *Segnalazione generale* in fondo. Il gateway
rilegge i dispositivi ogni cinque minuti, e prima quando cambia una spia generale: dopo
aver cambiato una batteria, la riga sparisce entro qualche minuto.

Le stesse entità (`binary_sensor.centrale_tecnoalarm_batteria_…`, `…_guasto_…`,
`…_mancanza_rete_…`) si possono usare nelle automazioni, per esempio per una notifica.

### Il registro eventi

Gli ultimi 50 eventi letti dalla centrale (**gateway V0.8.54 o successivo**), richiudibile
e chiuso all'apertura. La scheda trova l'entità da sola e continua a funzionare anche se
la si rinomina. Il gateway ne conserva fino a 500: quando sono di più la scheda scrive
«ultimi 50 di N» e rimanda alla Dashboard del gateway.

> [!TIP]
> L'elenco viaggia in un attributo di qualche kilobyte. Su un impianto movimentato
> conviene escluderlo dal registratore:
>
> ```yaml
> recorder:
>   exclude:
>     entity_globs:
>       - sensor.*ultimo_evento_centrale
> ```

### Il tastierino che si apre da solo

Entri dalla porta ritardata con l'impianto inserito: **sul tablet dell'ingresso il
tastierino per disinserire compare da solo**, sopra qualunque pagina, appena lo schermo
torna vivo. Sugli altri dispositivi non cambia niente.

Si accende in **due posti**:

1. **Nelle opzioni dell'integrazione**, l'interruttore dell'impianto, spento di fabbrica.
   Lì si vede anche l'elenco dei dispositivi abilitati e si revocano.
2. **Nella scheda**, su ogni dispositivo, la riga *Tastierino automatico* col pulsante
   *Attiva qui*: lo accendi **camminando fino a quel tablet**.

> [!IMPORTANT]
> **L'abilitazione è legata all'indirizzo con cui si apre Home Assistant**, non al
> dispositivo: `https://<id>.ui.nabu.casa` e `http://homeassistant.local:8123` sono due
> indirizzi distinti. L'app companion commuta da sola fra interno ed esterno, quindi il
> tastierino va abilitato **una volta per ciascun indirizzo** (nell'elenco compaiono due
> voci per lo stesso dispositivo). In alternativa si imposta nell'app un indirizzo unico.
> L'indirizzo interno va scritto **come nome**, non come IP.

**Dopo un aggiornamento** una pagina sempre aperta continua a usare la versione con cui si è
aperta. Dalla 2.12.0, dopo l'aggiornamento e il riavvio di Home Assistant, sui dispositivi
abilitati la pagina si ricarica da sola, una volta, appena è a riposo: Home Assistant avviato
e collegato, nessun programma nel tempo di ingresso o in allarme, tastierino chiuso, nessun
suono, niente in corso al videocitofono Nexus (dalla sua 0.3.16 chiamate, conversazioni e
suonate recenti; con le versioni prima solo la sua plancia o il riquadro del fuoriporta
aperti) e nessun tocco sullo
schermo nell'ultimo minuto (anche lo schermo che si sveglia conta come un tocco). Succede solo
nelle plance e nella Panoramica, mai mentre si modifica una plancia, con una finestra di Home
Assistant aperta (impostazioni di un'entità o di un'area, «Modifica Panoramica») né col fuoco
in una pagina web dentro una card: nelle Impostazioni, negli Strumenti per sviluppatori, nei
componenti aggiuntivi e negli altri pannelli la pagina resta com'è finché non la
ricarichi tu. Gli altri dispositivi si ricaricano
a mano: nell'app companion basta chiuderla e riaprirla, oppure *Impostazioni → App companion →
Ricarica frontend*. Con Home Assistant precedente al 2026.11 la pagina ricaricata può arrivare
ancora dalla cache del browser, con la versione di prima: non riprova (niente ricariche a
catena) e la versione nuova arriva alla prossima ricarica fatta a mano. Dove il suono parte
solo dopo un tocco, dopo la ricarica il tocco serve di nuovo.

**Aggiornando alla 2.12.0** la pagina già aperta non sa ancora ricaricarsi: dopo
l'aggiornamento e il riavvio di Home Assistant, sui tablet a muro chiudi l'app Home Assistant
e riaprila **una volta**, poi rientra in Accesso Guidato. Dagli aggiornamenti successivi non
serve più.

Due limiti: a schermo spento la pagina è congelata, quindi il tastierino compare appena
tocchi; e un tastierino che si presenta da solo lo vede anche chi è entrato senza averne
diritto — non gli regala il codice, ma è comodità pagata in sicurezza.

### La suoneria del tablet (dalla 2.12.0)

Sugli stessi dispositivi dove si apre il tastierino (funzione accesa nelle opzioni e
dispositivo abilitato) **la pagina suona**:

- **tempo di ingresso**: il suono del tempo di ingresso, a ripetizione;
- **allarme**: il suono d'allarme, diverso dagli altri, a ripetizione; prende il posto del
  tempo di ingresso.

Il suono **segue lo stato del programma**: smette al disinserimento e anche a fine ciclo,
quando la centrale torna inserita da sola. Chiudere il tastierino non lo zittisce, e nemmeno
un breve buco del collegamento con Home Assistant. Un iPad che si risveglia, o una pagina che
si ricarica, suona solo se il tempo di ingresso o l'allarme sono ancora in corso: al risveglio
aspetta che Home Assistant confermi lo stato di adesso (di solito un attimo; dopo un sonno
lungo, il tempo di ricollegarsi), così non suona un allarme finito mentre dormiva. Su un gateway precedente alla V0.8.59 la pagina non suona: lì i
programmi non vanno mai né in ingresso né in allarme (e il tastierino automatico non si
abilita); se la versione del gateway non si legge, suona solo l'allarme. Sui dispositivi non
abilitati la pagina non suona mai; un telefono abilitato suona come il tablet.

La pagina non tiene acceso lo schermo: se l'iPad va in standby mentre suona, iOS ferma il
suono. Il blocco automatico dell'iPad conviene lasciarlo di qualche minuto.

A schermo spento la pagina è ferma: a svegliarla è l'opzione **«Kiosk da svegliare
(screensaver e standby)»**. Ai tablet di quell'elenco (servizi `notify.mobile_app_*`), quando
parte il tempo di ingresso e quando scatta l'allarme, anche senza tempo di ingresso (zona
istantanea), arrivano il comando che toglie lo screensaver della Companion e una notifica che
accende lo schermo anche dallo standby: la pagina si sveglia, mostra il tastierino e suona. La
notifica si cancella quando ingresso e allarme sono finiti; in Accesso Guidato iOS non la fa
suonare, fuori suona una volta col suono dell'avviso. Lo stesso tablet va abilitato anche per
il tastierino automatico, perché è lì che la pagina suona.

Serve perché un iPad a muro in **Accesso Guidato** riceve le notifiche (lo schermo si
accende) ma iOS non le fa suonare. I due suoni, `nexus_tempo_ingresso.wav` e
`nexus_allarme.wav`, sono **inclusi nell'integrazione**: non c'è niente da copiare. Il tempo di
ingresso è quello del campo «Suono iOS dell'avviso» (con «default» la pagina usa quello
incluso); per un suono tuo mettilo nella cartella `www` di Home Assistant (`/config/www`) e
scrivi il suo nome nel campo (un `.wav` vale sia per la pagina sia per la notifica degli
iPhone; un `.mp3` la pagina lo suona, ma come suono di notifica iOS potrebbe non valere e gli
iPhone userebbero quello standard; `.caf` e `.aiff` la pagina li suona solo nei browser Apple).
Se la cartella `www` non c'era, dopo averla creata va riavviato Home Assistant: la serve solo se
c'era all'avvio. Il file si controlla quando l'integrazione parte (avvio di Home Assistant,
ricarica dell'integrazione, modifica delle opzioni): se allora non c'è, o la cartella non è
ancora servita (per esempio un suono importato solo nell'app Companion), la pagina usa quello
incluso e, se il tastierino automatico è acceso con almeno un dispositivo abilitato, il registro
di Home Assistant lo segnala. Se poi aggiungi, rinomini o togli il file, ricarica l'integrazione
(menu ⋮ → Ricarica): fino ad allora la pagina resta sull'indirizzo di prima, e un file tolto
vuol dire tempo di ingresso muto. Se c'è anche il videocitofono Nexus, un solo suono alla volta:
l'allarme sopra tutto, poi il tempo di ingresso, poi il videocitofono.

Lo stesso `nexus_tempo_ingresso.wav` serve per il suono della **notifica** sugli iPhone, che va
importato nell'app Companion (Impostazioni → Notifiche → Suoni). Si scarica da Home Assistant
stesso, aggiungendo all'indirizzo con cui lo apri
`/nexus_tecnoalarm_local/suoni/nexus_tempo_ingresso.wav`, oppure da questo repository, cartella
`custom_components/nexus_tecnoalarm/www/suoni/`.

**Da fare su ogni iPad a muro** (una volta):

1. Nell'app Home Assistant: **Impostazioni → Debug**, scorri in fondo e tocca **10 volte il
   logo della casetta**; compare la sezione sviluppatore.
2. Apri **«WKWebView Media Playback»** e **spegni «Audio»** (acceso vuol dire che l'audio
   della pagina parte solo dopo un tocco).
3. Chiudi l'app dal multitasking e riaprila, poi rientra in Accesso Guidato.
4. Metti il volume dell'iPad al livello voluto prima di avviare l'Accesso Guidato (lì i
   tasti del volume possono essere bloccati).

Senza il passo 2 iOS blocca il suono: in basso compare «Suono bloccato: tocca qui per
attivarlo» e il suono parte al primo tocco sulla pagina (sull'avviso o altrove, anche sul
tastierino).

## Card della tastiera

```yaml
type: custom:nexus-tecnoalarm-card
entity: sensor.nexus_tecnoalarm_keypad
```

Display a campo reale 16×2, spie con i nomi per esteso, programmi come fascia di
segnalazioni, tasti a pastiglia. Segue il tema di Home Assistant, chiaro e scuro.

L'entità **Tastiera remota** la spegne: spenta, il collegamento verso il gateway si chiude
davvero e un tasto inviato viene rifiutato con *«Tastiera remota spenta»*. Si accende e si
spegne dalla riga in fondo alla scheda allarme.

Quando si aggiunge la card dal catalogo, **nasce già con la condizione di visibilità**
sull'interruttore di quell'impianto, così sparisce dalla plancia quando la tastiera è
spenta. Per una card già in plancia si aggiunge a mano:

```yaml
visibility:
  - condition: state
    entity_id: switch.<tuo>_tastiera_remota
    state: "on"
```

L'identificativo dell'interruttore **non è uguale su tutti gli impianti**: cercalo come
*Tastiera remota* nel selettore delle entità invece di copiarlo da qui.

## Il codice

Non viene mai mostrato — sul display ci sono pallini — e si cancella da solo dopo trenta
secondi. Si passa al servizio `alarm_control_panel.alarm_disarm`. Dal gateway **V0.8.31**
lo verifica il gateway; con i precedenti lo verifica Home Assistant.

## La versione del gateway

La scheda **sa con quale gateway sta parlando** e accende solo ciò che quel gateway sa
fare. Serve perché gli aggiornamenti non viaggiano insieme: l'integrazione la aggiorna
HACS, il gateway lo aggiorna l'installatore.

| con gateway | la scheda |
|---|---|
| **V0.8.59 e successivi** | tutto: ingresso distinto dall'uscita, allarme in corso letto dal programma, tastierino automatico disponibile |
| **precedenti** | `pending` resta *In inserimento…*, perché lì è il tempo d'uscita; l'allarme in corso si legge dal sensore generale; la riga del tastierino automatico non compare |

Versione assente o illeggibile vale **vecchio**. L'ordine consigliato è prima il gateway,
poi l'integrazione, ma invertirlo non produce messaggi sbagliati: solo funzioni che
aspettano.

## Servizi

`nexus_tecnoalarm.send_key` — invia un tasto. Campo `code`, 0-9 per le cifre e 10-15 per i
tasti funzione. Con più gateway configurati si aggiunge `entry_id`.

`nexus_tecnoalarm.keypad_presence` — battito di presenza, chiamato dalla card. Non serve
invocarlo a mano.

`nexus_tecnoalarm.registra_dispositivo` e `nexus_tecnoalarm.dimentica_dispositivo` —
abilitano o revocano il tastierino automatico su un dispositivo. Li chiama la scheda, e
sono **riservati agli amministratori**.

## Licenza

Apache 2.0 — Copyright 2026 Automatic Systems. Vedi [LICENSE](LICENSE).
