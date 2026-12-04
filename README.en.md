# classeviva mcp

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https.//github.com/open-viva/mcp.git)

an mcp server that lets claude read your classeviva (spaggiari) student account. ask it about homeworks, grades, your agenda and the noticeboard, get a study plan for the week, and mark homeworks as done.

built on the unofficial api documented at https://github.com/open-viva/endpoints. not affiliated with spaggiari.

## what you can ask

- "what homeworks do i have?"
- "what are my latest grades in math?"
- "what are my averages?"
- "how should i schedule my week?"
- "any new notices? read the one about the trip and download the attachment"
- "mark the italian homework as done"

## tools

| tool | what it does |
|---|---|
| get_profile | name, class and school year |
| get_homeworks | homeworks, pending by default, with due dates and overdue flags |
| mark_homework_done | mark a homework as done, or undo it with done=false |
| get_grades | grades, filter by subject, period, date or count |
| get_averages | averages per subject and per period |
| get_agenda | agenda events like tests and bookings, next 14 days by default |
| get_lessons | topics taught in class, today by default |
| get_absences | absences, late entries and early exits with justification state |
| get_noticeboard | noticeboard list with attachment names, filter unread or by title |
| read_notice | full text of a notice |
| download_notice_attachment | saves a notice attachment to disk and returns the path |
| get_week_overview | pending homeworks by due day, agenda events and overdue work, made for planning |

there is also a prompt called plan_my_week that asks claude to build a day by day schedule.

## setup

you need node 20 or newer.

```
cd mcp
npm install
```

run `pwd` inside the folder to get the absolute path, you will need it below.

### credentials

| variable | required | notes |
|---|---|---|
| classeviva_user | yes | your username or email |
| classeviva_pass | yes | your password |
| classeviva_cid | no | school code, usually empty |
| classeviva_pin | no | only if your account has one |
| classeviva_account | no | account to pick if several match the login |
| classeviva_download_dir | no | default is ~/downloads/classeviva |

upper case names work too.

### claude code

```
claude mcp add classeviva -e classeviva_user=your_user -e classeviva_pass=your_pass -- node /absolute/path/to/mcp/src/index.js
```

### claude desktop

add this to the config file (settings, developer, edit config) and restart the app:

```json
{
  "mcpServers": {
    "classeviva": {
      "command": "node",
      "args": ["/absolute/path/to/mcp/src/index.js"],
      "env": {
        "classeviva_user": "your_user",
        "classeviva_pass": "your_pass"
      }
    }
  }
}
```

## how it works

- logs in with the web login endpoint and keeps the session cookies in memory
- re-authenticates automatically if the session expires
- finds your numeric student id from whoami, so you never have to type it
- all api logic lives in [@open-viva/js-sdk](https://github.com/open-viva/js-sdk), a standalone zero-dependency client

## notes

- credentials stay on your machine, they are only sent to spaggiari
- read_notice marks the notice as read on classeviva, that is how the api works
- homework files are listed but not downloaded yet, the docs do not describe their download ids
- if login fails from a server or cloud host, spaggiari may be blocking it; run the server on your own computer

## remote server on cloudflare workers

the same tools also run as a remote, multi-user mcp server. users add it to claude as a connector, click connect, and sign in on a page served by the worker. no tokens to copy and nothing to run locally.

### how credentials are handled

the password is sent once to the connect page, checked with a real classeviva login, and stored only inside the oauth grant. grants live in workers kv, and the credentials in them are encrypted with aes-gcm using a key that only the user's access token can unwrap. tokens, codes and secrets are stored as hashes only. each user has their own revocable grant.

one limit no design can remove: classeviva has no oauth, so while a request is running the worker holds the credentials in memory in clear. whoever deploys the worker could change the code to read them. the code is public so you can check what runs, but cloudflare gives no way to prove what is deployed. connect only to a worker run by someone you trust, or run your own.

### deploy

```
npm install
npx wrangler login
npx wrangler deploy
```

there are no secrets to set and no id to put in wrangler.toml. the OAUTH_KV binding has no id on purpose so the file can stay in a public repo; recent wrangler versions create and bind the namespace on the first deploy. if yours does not, create it by hand:

```
npx wrangler kv namespace create OAUTH_KV
```

and add the printed id to the `kv_namespaces` block of wrangler.toml. a kv id is not a secret, it is useless without access to your cloudflare account.

### use it

in claude, add a custom connector with the url `https://classeviva-mcp.<your-subdomain>.workers.dev/mcp`, click connect, sign in with your classeviva account and approve. in claude code:

```
claude mcp add --transport http classeviva https://classeviva-mcp.<your-subdomain>.workers.dev/mcp
```

then run `/mcp` and authenticate.

the access token lasts one hour and is refreshed by claude; the grant lasts 30 days. if you change your classeviva password, disconnect and connect again.

download_notice_attachment returns the file as a text block with the base64 bytes after the prefix `BASE64_PDF:`, up to 3 mb. a first text block carries the file name, mime type and size as json.

`npm run dev` starts the worker locally with `wrangler dev`.

## license

gpl v3. see [LICENSE](./LICENSE)
