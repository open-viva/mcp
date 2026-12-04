# classeviva mcp

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https.//github.com/open-viva/mcp.git)

un server mcp che permette a claude di leggere il tuo account classeviva (spaggiari). chiedigli i compiti, i voti, l'agenda e le comunicazioni, fatti fare un piano di studio per la settimana, segna i compiti come fatti.

costruito sulle api non ufficiali documentate su https://github.com/open-viva/endpoints. non affiliato con spaggiari.

## cosa puoi chiedere

- "che compiti ho?"
- "ultimi voti in matematica?"
- "quali sono le mie medie?"
- "come organizzo la settimana?"
- "ci sono comunicazioni nuove? leggimi quella della gita e scarica l'allegato"
- "segna il compito di italiano come fatto"

## strumenti

| strumento | cosa fa |
|---|---|
| get_profile | nome, classe e anno scolastico |
| get_homeworks | compiti, di default quelli in sospeso, con scadenze e flag di ritardo |
| mark_homework_done | segna un compito come fatto, o annulla con done=false |
| get_grades | voti, filtrabili per materia, periodo, data o numero |
| get_averages | medie per materia e per periodo |
| get_agenda | eventi come verifiche e prenotazioni, di default i prossimi 14 giorni |
| get_lessons | argomenti svolti in classe, di default oggi |
| get_absences | assenze, entrate in ritardo e uscite anticipate con stato giustificazione |
| get_noticeboard | lista delle comunicazioni con nomi allegati, filtrabile per non lette o titolo |
| read_notice | testo completo di una comunicazione |
| download_notice_attachment | salva un allegato su disco e restituisce il percorso |
| get_week_overview | compiti per giorno di scadenza, eventi in agenda e lavoro arretrato, pensato per pianificare |

c'e anche un prompt plan_my_week che chiede a claude di costruire un piano giorno per giorno.

## installazione

serve node 20 o superiore.

```
cd mcp
npm install
```

esegui `pwd` nella cartella per ottenere il percorso assoluto, servirà più avanti.

### credenziali

| variabile | obbligatoria | note |
|---|---|---|
| classeviva_user | si | username o email |
| classeviva_pass | si | password |
| classeviva_cid | no | codice scuola, di solito vuoto |
| classeviva_pin | no | solo se il tuo account ce l'ha |
| classeviva_account | no | account da usare se il login ne trova piu di uno |
| classeviva_download_dir | no | default ~/downloads/classeviva |

funzionano anche i nomi in maiuscolo.

### claude code

```
claude mcp add classeviva -e classeviva_user=utente -e classeviva_pass=password -- node /percorso/assoluto/mcp/src/index.js
```

### claude desktop

aggiungi questo al file di configurazione (impostazioni, sviluppatore, modifica configurazione) e riavvia l'app:

```json
{
  "mcpServers": {
    "classeviva": {
      "command": "node",
      "args": ["/percorso/assoluto/mcp/src/index.js"],
      "env": {
        "classeviva_user": "utente",
        "classeviva_pass": "password"
      }
    }
  }
}
```

## come funziona

- fa il login con l'endpoint web e mantiene i cookie di sessione in memoria
- si ri-autentica da solo se la sessione scade
- ricava il tuo id numerico da whoami, non devi digitarlo
- tutta la logica api e in [@open-viva/js-sdk](https://github.com/open-viva/js-sdk), un client senza dipendenze

## note

- le credenziali restano sul tuo computer, vengono inviate solo a spaggiari
- read_notice segna la comunicazione come letta su classeviva, e cosi che funziona l'api
- gli allegati dei compiti sono elencati ma non ancora scaricabili, la documentazione non descrive i loro id di download
- se il login fallisce da un server o host cloud, spaggiari potrebbe bloccare la richiesta; esegui il server sul tuo computer

## server remoto su cloudflare workers

gli stessi strumenti girano anche come server mcp remoto e multi-utente. gli utenti lo aggiungono a claude come connector, cliccano connetti e accedono su una pagina servita dal worker. nessun token da copiare, niente da avviare in locale.

### come vengono gestite le credenziali

la password viene inviata una volta alla pagina di connessione, verificata con un login reale su classeviva, e salvata solo all'interno del grant oauth. i grant vivono in workers kv, e le credenziali al loro interno sono cifrate con aes-gcm usando una chiave che solo il token di accesso dell'utente puo sbloccare. token, codici e segreti sono salvati solo come hash. ogni utente ha il proprio grant revocabile.

un limite che nessun design puo eliminare: classeviva non ha oauth, quindi mentre una richiesta e in corso il worker tiene le credenziali in memoria in chiaro. chi deploya il worker potrebbe modificare il codice per leggerle. il codice e pubblico e puoi verificare cosa gira, ma cloudflare non offre modo di provare cosa e effettivamente deployato. connettiti solo a un worker gestito da qualcuno di cui ti fidi, o deploya il tuo.

### deploy

```
npm install
npx wrangler login
npx wrangler deploy
```

non ci sono segreti da configurare ne id da mettere in wrangler.toml. il binding OAUTH_KV non ha id di proposito cosi il file puo stare in un repo pubblico; le versioni recenti di wrangler creano e collegano il namespace al primo deploy. se la tua versione non lo fa, crealo a mano:

```
npx wrangler kv namespace create OAUTH_KV
```

e aggiungi l'id stampato al blocco `kv_namespaces` di wrangler.toml. un id kv non e un segreto, e inutile senza accesso al tuo account cloudflare.

### usarlo

in claude, aggiungi un connector personalizzato con l'url `https://classeviva-mcp.<tuo-sottodominio>.workers.dev/mcp`, clicca connetti, accedi con il tuo account classeviva e approva. in claude code:

```
claude mcp add --transport http classeviva https://classeviva-mcp.<tuo-sottodominio>.workers.dev/mcp
```

poi esegui `/mcp` e autenticati.

il token di accesso dura un'ora e viene rinnovato da claude; il grant dura 30 giorni. se cambi la password di classeviva, disconnetti e connetti di nuovo.

download_notice_attachment restituisce il file come blocco di testo con i byte in base64 dopo il prefisso `BASE64_PDF:`, fino a 3 mb. un primo blocco di testo contiene nome file, tipo mime e dimensione in json.

`npm run dev` avvia il worker in locale con `wrangler dev`.

## licenza

gpl v3. vedi [LICENSE](./LICENSE)
