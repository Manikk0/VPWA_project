import { register } from 'register-service-worker'

// registracia service workera
// subor service workera vygeneruje Quasar pri builde
register(import.meta.env.QUASAR_SERVICE_WORKER_FILE, {
  // service worker je aktivny a aplikacia bezi cez neho
  ready() {
    console.log('Service worker je aktívny.')
  },

  // service worker sa podarilo zaregistrovat
  registered() {
    console.log('Service worker bol zaregistrovaný.')
  },

  // subory aplikacie su ulozene v cache
  cached() {
    console.log('Aplikácia je uložená pre použitie offline.')
  },

  // na serveri je nova verzia aplikacie, stahuje sa
  updatefound() {
    console.log('Sťahuje sa nová verzia aplikácie.')
  },

  // nova verzia je stiahnuta
  updated() {
    console.log('Nová verzia aplikácie je pripravená, obnovte stránku.')
  },

  // pouzivatel nie je pripojeny na internet
  offline() {
    console.log('Nie ste pripojený na internet, aplikácia beží offline.')
  },

  // registracia sa nepodarila
  error(err) {
    console.error('Chyba pri registrácii service workera:', err)
  },
})
