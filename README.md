# ChatLine

Progresívna webová aplikácia (PWA) na textovú komunikáciu v štýle IRC / Slack. Semestrálny projekt z predmetu VPWA.

Používateľ sa zaregistruje, vytvára kanály (verejné aj súkromné), posiela správy a ovláda kanály príkazmi v príkazovom riadku (`/join`, `/invite`, `/kick`, ...). Správy, pozvánky a informácia „práve píše...“ chodia ostatným naživo cez WebSocket.

## Technológie

| Časť | Technológia |
|---|---|
| Frontend (SPA / PWA) | [Quasar 2](https://quasar.dev) (Vue 3), Pinia, Axios, socket.io-client |
| Backend | [AdonisJS 7](https://adonisjs.com), Lucid ORM, VineJS, Socket.IO |
| Databáza | PostgreSQL |

## Štruktúra repozitára

```
vpwa-project/
├── frontend/          Quasar aplikácia (SPA / PWA)
│   ├── src/           stránky, layouty, store (Pinia), pomocné funkcie
│   └── src-pwa/       PWA – manifest a registrácia service workera
└── backend/           AdonisJS server (REST API + Socket.IO)
    ├── app/           controllery, modely, validátory, služby
    ├── database/      migrácie a seeder s testovacími dátami
    └── start/         routy, socket.io server, mazanie neaktívnych kanálov
```

## Požiadavky

- [Node.js](https://nodejs.org) 22.12 alebo novší
- [PostgreSQL](https://www.postgresql.org) (vyvíjané na verzii 18)

## Inštalácia a spustenie

### 1. Databáza

V PostgreSQL vytvorte prázdnu databázu, napríklad cez pgAdmin alebo `psql`:

```sql
CREATE DATABASE chatline;
```

### 2. Backend

```bash
cd backend
npm install
```

Skopírujte súbor `.env.example` na `.env` a doplňte v ňom prístup k databáze (`DB_USER`, `DB_PASSWORD`, `DB_DATABASE`). Potom vygenerujte kľúč aplikácie:

```bash
node ace generate:key
```

Vytvorte tabuľky a naplňte ich testovacími dátami:

```bash
node ace migration:fresh --seed
```

Spustite server, ktorý pobeží na `http://localhost:3333`:

```bash
npm run dev
```

### 3. Frontend

V novom termináli:

```bash
cd frontend
npm install
npm run dev
```

Aplikácia sa otvorí na `http://localhost:9000`. Adresa backendu je nastavená v `frontend/src/config/app.js` (`SERVER_URL`).

### Spustenie ako PWA

```bash
cd frontend
npm run dev:pwa      # vývojový režim s PWA (service worker, manifest)
npm run build:pwa    # produkčný build do priečinka dist/pwa
```

## Testovacie účty

Seeder vytvorí 6 používateľov. Všetci majú heslo **`heslo123`**:

| Nickname | Email | Poznámka |
|---|---|---|
| `juro` | juro@test.sk | správca kanálov `general` a `test1` |
| `jozef` | jozef@test.sk | správca kanála `test2` |
| `ed` | ed@test.sk | stav DND, má ban v kanáli `random` a 2 hlasy na vyhodenie z `general` |
| `mara` | mara@test.sk | notifikácie iba pre @zmienky |
| `peto` | peto@test.sk | stav offline |
| `zuzka` | zuzka@test.sk | |

Prihlásiť sa dá nickom aj emailom.

Databázu je možné kedykoľvek vrátiť do pôvodného stavu príkazom `node ace migration:fresh --seed` (v priečinku `backend`). Tento príkaz zmaže všetky dáta.

## Príkazy v príkazovom riadku

| Príkaz | Popis |
|---|---|
| `/join nazov` | pridá sa do verejného kanála, ak kanál neexistuje, vytvorí ho |
| `/join nazov private` | vytvorí súkromný kanál |
| `/invite @nick` | pozve používateľa (v súkromnom kanáli iba správca; správca tým zruší aj ban) |
| `/revoke @nick` | odoberie používateľa zo súkromného kanála (iba správca) |
| `/kick @nick` | hlas za vyhodenie (3 hlasy = trvalý ban), správca vyhodí hneď |
| `/quit` | zruší kanál (iba správca) |
| `/cancel` | opustí kanál (ak je to správca, kanál zanikne) |
| `/list` | zobrazí členov kanála |
| `@nick` v správe | označí používateľa, správa sa mu zvýrazní |

Kanál, do ktorého 30 dní nepribudla žiadna správa, sa automaticky zmaže (kontrola beží pri štarte backendu a potom každú hodinu).