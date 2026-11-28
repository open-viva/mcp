# classeviva mcp

an mcp server that lets claude read your classeviva (spaggiari) student account. ask it about homeworks, grades, your agenda and the noticeboard, get a study plan for the week, and mark homeworks as done.

it is built on the unofficial, community documented api at https://github.com/open-viva/endpoints and is not affiliated with spaggiari.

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

the server reads these environment variables:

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
- logs in again by itself if the session expires (401)
- finds your numeric student id from whoami, so you never have to type it
- the attachment endpoint answers with a redirect to a signed link, which the server follows and saves as a file
- logs go to stderr only, stdout is reserved for the mcp protocol

## notes

- credentials stay on your machine, they are only sent to spaggiari
- read_notice marks the notice as read on classeviva, that is how the api works
- mark as done sends the form body documented in the openapi file (homeworkMarkedDone=true or false), and skips the request if the homework is already in the wanted state
- the docs do not describe homework attachment objects or their download ids, so homework files are listed but the server does not download them yet
- all the api logic lives in @open-viva/js-sdk, a standalone zero dependency client with every documented endpoint, see its readme
- if login fails from a server or cloud host, spaggiari may block it, run the server on your own computer

## license

mit
