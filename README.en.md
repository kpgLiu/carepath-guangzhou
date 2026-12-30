# CarePath Guangzhou · 穗医通行

[简体中文](README.md) · **English** · [Bilingual PDF guide](output/pdf/CarePath-Guangzhou-Guide.pdf) · [Roadmap](docs/08-implementation-checklist.md) · [Contributing](CONTRIBUTING.md)

![CarePath Guangzhou](docs/assets/carepath-guangzhou.png)

> “I don’t feel well. Which department should I ask for? Can someone help me see a doctor?”

CarePath helps adults in Guangzhou prepare for an outpatient visit and talk with hospital staff in English and Chinese. Use the mobile or desktop web app to make a bilingual visit card, take turns speaking on one phone, or request a free volunteer companion.

**M10 · Local pilot · [Source available](LICENSE)**

The project aims to cover hosting and one maintainer’s time. There are no platform fees, commissions or deposits for volunteer visits. Hospital charges are separate. Volunteer recruitment and on-site trials are still pending.

## Contributors

| Contributor | Role |
| --- | --- |
| [kpgLiu](https://github.com/kpgLiu) | Project founder and maintainer. Leads the public-interest mission, product decisions and acceptance testing. |
| **GPT-6.3 Astra** · Codex | Primary AI collaborator on interaction design, frontend and backend implementation, automated tests, privacy reviews and bilingual documentation. |

**Contact the maintainer** · [Telegram @Goodduckkk](https://t.me/Goodduckkk)

Get in touch about feedback, volunteering or code contributions. Please keep medical records, IDs, personal health details and credentials out of Telegram. This channel cannot provide medical advice or emergency help.

## Try a conversation without an account

Use Node.js 22.12+ in the 22.x series or Node.js 24.x, with npm. If you already have a checkout, start at `cd frontend` in the repository root.

```sh
git clone https://github.com/kpgLiu/carepath-guangzhou.git
cd carepath-guangzhou
cd frontend
npm ci
npm run dev
```

1. Open [localhost:5173](http://localhost:5173/) and select **I’m at the hospital**.
2. Type **I have a toothache.** or choose it with **+**, then tap send. The Chinese line reads **我牙痛。** Tap either line to hear it in that language if a voice is available.
3. Pass the phone to the other speaker. Send **您有预约吗？** and check the English translation, **Do you have an appointment?**

This demo uses the built-in set of **109 phrase pairs**. It works without a database or model key. You can also try the [visit card](http://localhost:5173/card), [hospital phrases](http://localhost:5173/phrases) and [first-visit checklist](http://localhost:5173/guide). API requests may fail until you start the backend.

To try offline mode, run `npm run build && npm run preview` in `frontend/`. Open [localhost:4173](http://localhost:4173/) online first and let the service worker cache the built app. The cache covers static tools and fixed phrases. Accounts, volunteer search and live bookings need a connection.

## Find the right starting point

[![Mobile screenshots of the home page, department question, visit card and two-way chat](docs/assets/visit-preview.png)](output/pdf/CarePath-Guangzhou-Guide.pdf)

The screenshots use fictional examples. The [16-page guide](output/pdf/CarePath-Guangzhou-Guide.pdf) has separate paths for patients, hospital staff, volunteers and reviewers.

| On the home page | What happens next |
| --- | --- |
| **I need to see a doctor** | Describe symptoms in either language. Check the extracted details, then show staff a question about the department. You can carry confirmed details into a bilingual card. |
| **I need a companion** | Search by language and Guangzhou time. Sign in to ask a specific volunteer or post a request for an eligible volunteer to accept. |
| **I’m at the hospital** | Start a conversation for the current desk. Each message shows the original and translation together. Leaving or refreshing clears the conversations. |
| **It’s my first visit in China** | Choose a checklist based on whether you already have an appointment. Show staff a question if you get stuck at registration. |

Department names are prompts to verify with staff. CarePath does not diagnose, assess urgency, advise on treatment, recommend hospitals, provide professional navigation or book a doctor. Ask hospital staff for a qualified interpreter when clinical decisions are involved.

### How volunteer visits work

- **Patients** review the campus, time, language and tasks before posting. The request leaves out symptoms, visit cards and contact details. A possible match still needs acceptance. Keep your plans for care even if no one responds.
- **Volunteers** open **Account → Volunteer in Guangzhou**, choose campuses, languages, times and tasks, and agree to the volunteer terms. Reviewers check spoken language, attendance, availability and role boundaries before publication.
- **Both participants** receive an in-app notification after acceptance. Open the same booking to agree on a meeting point, chat, check in and close the visit. The patient can leave private feedback.

See the [pilot walkthrough](docs/12-volunteer-pilot.md) for review, cancellation and handoff scenarios. Use synthetic data throughout testing.

## Run the full stack

You’ll also need Python 3.13, uv, and a running PostgreSQL 16 instance with `psql`. Start each service in a separate terminal from the repository root.

**1. FastAPI and PostgreSQL**

For a fresh local setup, the provisioning script needs permission to create roles and databases. It creates four isolated environments for development, tests, integration and local production. Set `CAREPATH_PG_SOCKET` and `CAREPATH_PG_PORT` if the socket directory or port differs from `/tmp` and `5432`. For an existing project database, follow the [backend setup](backend/README.md).

```sh
python3 scripts/provision-local-postgres.py
cd backend
uv sync --locked
uv run --locked alembic upgrade head
uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Check [API health](http://127.0.0.1:8000/health) and [database readiness](http://127.0.0.1:8000/ready).

**2. React user app**

Keep the demo server running or repeat the [frontend steps](#try-a-conversation-without-an-account). Development verification emails go to the private `.local/mail/` directory.

**3. Umi admin app**

```sh
cd admin-frontend
npm ci
PORT=8001 npm run dev
```

Create a test administrator from `backend/` with `uv run --locked python -m app.auth.cli create-admin admin@example.com`. Follow the authenticator prompts, then sign in at [localhost:8001](http://localhost:8001/). Volunteer matching needs a configured campus, a meeting point and an approved volunteer with matching availability.

### Speech, translation and privacy

Local rules work without an external model. The server can use DeepSeek or OpenAI for optional text processing. Keep provider keys on the server. With DeepSeek transcription enabled, hold to record, release to preview and explicitly approve uploading the clip. Review the transcript before translating. Browser dictation may transmit audio to its own provider as you speak. Optional self-hosted Kokoro reads individual lines aloud.

See [care tools, consent and voice setup](docs/10-care-support.md) and the [local HTTPS runbook](docs/09-local-production.md). Keep real patient details, recordings and credentials out of demos, issues and pull requests.

## Verify a change

Run these commands from the repository root after setup. The backend subshell loads the dedicated test configuration. Use only an isolated test database.

```sh
(cd frontend && npm test && npm run build)
(cd admin-frontend && npm run typecheck && npm run build)
(
  set -e
  cd backend
  set -a
  . ../.local/test.env
  set +a
  uv run --locked alembic upgrade head
  uv run --locked alembic check
  uv run --locked pytest -q
)
```

The [engineering workflow](.github/workflows/m0.yml) runs on pushes and pull requests. Start with the [architecture](docs/03-architecture.md), [public-interest model](docs/11-public-interest.md) and [contribution guide](CONTRIBUTING.md).

## License

Original project material is available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Section 2 excludes Anthropic and the related parties and systems defined there. Section 2(c) allows independent licensees to choose tools for their own non-Anthropic purposes. Keep the notices and carry the exclusion forward when redistributing. Third-party code, models, fonts and assets retain their own licenses.

The exclusion makes this a source-available project outside the [OSI Open Source Definition, section 5](https://opensource.org/osd). Read the [full terms](LICENSE) and [upstream license](https://github.com/the-shop/mitnc/blob/main/versions/MITNC-1.0/LICENSE) before reuse.
