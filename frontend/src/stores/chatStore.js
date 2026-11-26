import { defineStore } from 'pinia'
import { Dialog, AppVisibility } from 'quasar'
import {
  formatTime,
  showSystemNotification,
  get_name_from_nick,
  getUserStatus,
  notifySuccess,
  notifyError,
  notifyWarning,
  notifyInfo,
} from '@/utils/helper_functions'
import { api } from '@/boot/axios'
import { connectSocket, disconnectSocket, getSocket } from '@/utils/socket'

const statusNames = { online: 'Online', dnd: 'DND', offline: 'Offline' }

// jednoduchy store pre spravu kanalov a pouzivatelov
export const useChatStore = defineStore('chat', {
  state: () => ({
    // aktualne prihlaseny pouzivatel (predvolene ziadny, nutne sa prihlasit)
    currentUser: null,

    // zoznam pouzivatelov (prihlaseny + clenovia jeho kanalov)
    // kazdy pouzivatel: { nick, name, status, onlyMentions }
    users: [],

    // meno aktualne vybraneho kanala
    activeChannelName: 'general',

    // kanaly prihlaseneho pouzivatela
    channels: [],

    // nacitane spravy pre jednotlive kanaly
    messages: {},

    // ci ma kanal na serveri este starsie spravy, ktore sme nenacitali
    hasMoreMessages: {},

    // slovnik pre pisucich pouzivatelov v kanaloch { general: ['ed', 'mara'] }
    typingUsers: {},

    // slovnik pre rozpisane texty sprav pouzivatelov { general: { ed: 'Ahoj...' } }
    typingDrafts: {},

    // pocet sprav, o ktorych prisla notifikacia, kym aplikacia nebola viditelna
    missedMessagesCount: 0,
  }),

  getters: {
    // vrati cele meno aktualne prihlaseneho pouzivatela
    currentUserName: (state) => {
      return get_name_from_nick(state.currentUser, state.users)
    },

    // vrati zoznam pisucich pouzivatelov pre aktualne vybrany kanal
    currentTypingUsers(state) {
      return state.typingUsers[state.activeChannelName] || []
    },

    // vrati stav aktualne prihlaseneho pouzivatela (Online, DND, Offline)
    currentUserStatus: (state) => {
      return getUserStatus(state.currentUser, state.users)
    },

    // vrati ci ma prihlaseny pouzivatel zapnute notifikacie iba pre spravy s jeho @nick
    currentUserOnlyMentions: (state) => {
      const user = state.users.find((u) => u.nick === state.currentUser)
      // ak pouzivatel nema nastavenie, berieme ze chce vsetky notifikacie
      if (!user || !user.onlyMentions) return false
      return true
    },

    // vrati nacitane spravy pre aktualne vybrany kanal
    activeMessages() {
      return this.messages[this.activeChannelName] || []
    },

    // vrati iba kanaly, v ktorych je prihlaseny pouzivatel clenom
    myChannels: (state) => {
      const result = []
      for (const channel of state.channels) {
        // hladame ci je pouzivatel v zozname clenov kanala
        const isMember = channel.members.some((m) => m.name === state.currentUser)
        if (isMember) {
          result.push(channel)
        }
      }

      // kanaly s pozvankou dame na vrch zoznamu
      // ostatne kanaly ostanu v takom poradi, ako prisli zo servera
      result.sort((a, b) => {
        const posA = a.isHighlighted ? 0 : 1
        const posB = b.isHighlighted ? 0 : 1
        if (posA !== posB) {
          return posA - posB
        }

        // ak su oba kanaly zvyraznene, najnovsia pozvanka bude uplne navrchu
        if (a.isHighlighted && b.isHighlighted) {
          return new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime()
        }

        // ostatne kanaly nechame v povodnom poradi
        return 0
      })

      return result
    },

    // vrati objekt aktualne vybraneho kanala (iba ak je v nom pouzivatel clenom)
    activeChannel() {
      return this.myChannels.find((c) => c.name === this.activeChannelName)
    },

    // zisti ci je prihlaseny pouzivatel spravcom vybraneho kanala
    isCurrentAdmin: (state) => {
      if (!state.currentUser) return false
      const channel = state.channels.find((c) => c.name === state.activeChannelName)
      if (!channel) return false
      return channel.createdBy === state.currentUser
    },
  },

  actions: {
    // registracia noveho pouzivatela - udaje sa ulozia do databazy
    // pri chybe (napr. nickname uz existuje) server vrati chybu a funkcia ju posunie dalej do AuthPage
    async register(form) {
      const response = await api.post('/auth/signup', form)
      // server vrati { data: { user, token } }
      await this.setLoggedUser(response.data.data.user, response.data.data.token)
    },

    // prihlasenie - login moze byt email alebo nickname
    async login(login, password) {
      const response = await api.post('/auth/login', { login: login, password: password })
      await this.setLoggedUser(response.data.data.user, response.data.data.token)
    },

    // obnovenie prihlasenia po obnoveni stranky (ak mame ulozeny token)
    // vrati true ak je pouzivatel stale prihlaseny, inak false
    async restoreSession() {
      const token = localStorage.getItem('token')
      if (!token) return false

      try {
        // server podla tokenu vrati udaje prihlaseneho pouzivatela
        const response = await api.get('/account/profile')
        await this.setLoggedUser(response.data.data, null)
        return true
      } catch {
        // token uz neplati (alebo server nebezi) - zmazeme ho
        localStorage.removeItem('token')
        return false
      }
    },

    // odhlasenie - token sa zrusi na serveri aj v prehliadaci
    async logout() {
      try {
        await api.post('/account/logout')
      } catch {
        // aj ked sa odhlasenie na serveri nepodari, v prehliadaci pouzivatela odhlasime
      }
      localStorage.removeItem('token')
      // odpojime sa od socket.io, aby nam uz neprichadzali spravy
      disconnectSocket()
      this.currentUser = null
      // po odhlaseni vycistime zoznam pouzivatelov, kanalov, spravy aj "pise..."
      this.users = []
      this.channels = []
      this.messages = {}
      this.typingUsers = {}
      this.typingDrafts = {}
      // po odhlaseni vynulujeme pocet zmeskanych sprav
      this.missedMessagesCount = 0
    },

    // nacitanie zoznamu kanalov prihlaseneho pouzivatela zo servera
    async fetchChannels() {
      try {
        const response = await api.get('/channels')
        // server vrati zoznam kanalov, v ktorych je prihlaseny pouzivatel clenom
        this.channels = response.data

        // stavy clenov zo servera ulozime do zoznamu pouzivatelov
        // panel clenov zobrazuje stav cez getUserStatus, ktory cita prave tento zoznam
        for (const channel of this.channels) {
          for (const member of channel.members) {
            let existingUser = this.users.find((u) => u.nick === member.nickname)
            if (!existingUser) {
              existingUser = { nick: member.nickname, name: member.fullName }
              this.users.push(existingUser)
            }
            existingUser.status = statusNames[member.status]
          }
        }

        // ak aktualne vybrany kanal uz neexistuje medzi kanalmi pouzivatela, prepneme na prvy
        const stillInActive = this.channels.some((c) => c.name === this.activeChannelName)
        if (!stillInActive) {
          this.selectFirstChannel()
        }
      } catch {
        notifyError('Nepodarilo sa načítať kanály zo servera')
      }
    },

    // ulozenie prihlaseneho pouzivatela do store
    async setLoggedUser(user, token) {
      // token si ulozime do prehliadaca, aby pouzivatel ostal prihlaseny aj po obnoveni stranky
      if (token) {
        localStorage.setItem('token', token)
      }

      this.currentUser = user.nickname

      // prihlaseneho pouzivatela zo servera pridame / aktualizujeme v zozname pouzivatelov
      let existingUser = this.users.find((u) => u.nick === user.nickname)
      if (!existingUser) {
        existingUser = { nick: user.nickname }
        this.users.push(existingUser)
      }
      existingUser.name = `${user.firstName} ${user.lastName}`
      existingUser.status = statusNames[user.status]
      existingUser.onlyMentions = user.notifyOnlyMentions

      // nacitame aktualne kanaly pouzivatela zo servera
      await this.fetchChannels()

      // pripojime sa k socket.io, aby nove spravy a zmeny prichadzali hned
      this.connectToServer()
    },

    // pripojenie k socket.io serveru a nastavenie, co robit pri udalostiach zo servera
    connectToServer() {
      const socket = connectSocket(localStorage.getItem('token'))

      // niekto poslal novu spravu do kanala, v ktorom som clenom
      socket.on('message:new', (data) => {
        this.receiveMessage(data.channelName, data.message)
      })

      // v niektorom mojom kanali sa nieco zmenilo - jednoducho si znova nacitame zoznam kanalov
      socket.on('channels:changed', () => {
        this.fetchChannels()
      })

      // niekto ma pozval do kanala - kanal sa objavi zvyrazneny navrchu zoznamu
      socket.on('channel:invited', (data) => {
        notifyInfo(`Boli ste pozvaný do kanála #${data.name}`)
        this.fetchChannels()
      })

      // kanal zanikol (spravca ho zrusil alebo bol 30 dni neaktivny)
      socket.on('channel:deleted', (data) => {
        delete this.messages[data.name]
        notifyInfo(`Kanál #${data.name} zanikol`)
        this.fetchChannels()
      })

      // niekto v mojom kanali prave pise
      socket.on('typing', (data) => {
        const channel = this.channels.find((c) => c.id === data.channelId)
        if (!channel) return

        // prazdny text znamena, ze prestal pisat
        const isTyping = data.text !== ''
        this.setTyping(channel.name, data.nickname, isTyping, data.text)
      })
    },

    // poslanie rozpisaneho textu ostatnym clenom kanala
    // ak nezadame nazov kanala, posle sa do aktualne otvoreneho kanala
    sendTyping(text, channelName = this.activeChannelName) {
      const socket = getSocket()
      const channel = this.channels.find((c) => c.name === channelName)
      if (!socket || !channel) return

      socket.emit('typing', {
        channelId: channel.id,
        text: text,
      })
    },

    // prida spravu na koniec zoznamu sprav kanala, iba ak tam este nie je
    addMessage(channelName, message) {
      if (!this.messages[channelName]) {
        this.messages[channelName] = []
      }

      const alreadyAdded = this.messages[channelName].some((m) => m.id === message.id)
      if (alreadyAdded) {
        return false
      }

      this.messages[channelName].push(message)
      return true
    },

    // zmena stavu prihlaseneho pouzivatela (Online, DND, Offline)
    async setStatus(newStatus) {
      const user = this.users.find((u) => u.nick === this.currentUser)
      if (!user) return

      // ak pouzivatel klikol na stav, ktory uz ma, nic nemenime
      if (user.status === newStatus) return

      let serverStatus = null
      for (const key in statusNames) {
        if (statusNames[key] === newStatus) {
          serverStatus = key
        }
      }

      // pred prepnutim do offline oznamime ostatnym, ze uz nepiseme
      // (po prepnuti uz nebudeme v miestnosti kanala a oznam by sa k nim nedostal)
      if (newStatus === 'Offline') {
        this.sendTyping('')
      }

      // novy stav ulozime na serveri, aby ho videli aj ostatni pouzivatelia
      try {
        await api.patch('/account/status', { status: serverStatus })
      } catch {
        notifyError('Nepodarilo sa zmeniť stav')
        return
      }

      const wasOffline = user.status === 'Offline'

      user.status = newStatus

      // po navrate z offline sa kanaly aktualizuju
      // znova nacitame zoznam kanalov a spravy otvoreneho kanala (aj tie, co prisli pocas offline)
      if (wasOffline && newStatus !== 'Offline') {
        await this.fetchChannels()
        await this.fetchMessages(this.activeChannelName)
      }

      // kratka informacna notifikacia podla noveho stavu
      if (newStatus === 'DND') {
        notifyInfo('Nerušiť – upozornenia na nové správy sú vypnuté')
      } else if (newStatus === 'Offline') {
        notifyInfo('Ste offline – nové správy sa nezobrazujú')
      } else if (wasOffline) {
        notifyInfo('Ste opäť online, kanály boli aktualizované')
      } else {
        notifyInfo('Ste online – upozornenia na nové správy sú zapnuté')
      }
    },

    // nastavenie stavu pisania a rozpisanej spravy pre pouzivatela v kanali
    setTyping(channelName, nick, isTyping, draftText = '') {
      if (!this.typingUsers[channelName]) {
        this.typingUsers[channelName] = []
      }
      if (!this.typingDrafts[channelName]) {
        this.typingDrafts[channelName] = {}
      }

      if (isTyping) {
        if (!this.typingUsers[channelName].includes(nick)) {
          this.typingUsers[channelName].push(nick)
        }
        this.typingDrafts[channelName][nick] = draftText
      } else {
        this.typingUsers[channelName] = this.typingUsers[channelName].filter((n) => n !== nick)
        delete this.typingDrafts[channelName][nick]
      }
    },

    // vrati rozpisany text spravy daneho pouzivatela v aktualnom kanali
    getTypingDraft(nick) {
      if (!this.activeChannelName || !this.typingDrafts[this.activeChannelName]) {
        return ''
      }
      return this.typingDrafts[this.activeChannelName][nick] || ''
    },

    // zapnutie / vypnutie notifikacii iba pre spravy s nickom
    // nastavenie sa ulozi na serveri, aby ostalo aj po odhlaseni
    async setOnlyMentions(value) {
      const user = this.users.find((u) => u.nick === this.currentUser)
      if (!user) return

      try {
        await api.patch('/account/notifications', { onlyMentions: value })
      } catch {
        notifyError('Nepodarilo sa uložiť nastavenie upozornení')
        return
      }

      // server nastavenie ulozil, zmenime ho aj v prehliadaci
      user.onlyMentions = value
    },

    // prijatie novej spravy zo servera cez socket.io
    receiveMessage(channelName, serverMessage) {
      const message = this.convertServerMessage(serverMessage)
      const sender = message.user

      // spravu ulozime iba ak uz mame spravy kanala nacitane
      let isNew = true
      if (this.messages[channelName]) {
        isNew = this.addMessage(channelName, message)
      }

      // odosielatel uz nepise
      this.setTyping(channelName, sender, false)

      // vlastnu spravu a spravu, ktoru uz mame, neoznamujeme
      if (sender === this.currentUser || !isNew) return

      // notifikaciu ukazeme iba ak aplikacia nie je viditelna
      if (AppVisibility.appVisible) return

      // v stave DND notifikacie nechodia
      if (this.currentUserStatus !== 'Online') return

      // ak chce pouzivatel iba spravy s jeho nickom, ostatne spravy preskocime
      let mentionsMe = false
      if (message.mentions && message.mentions.includes(this.currentUser)) {
        mentionsMe = true
      }
      if (this.currentUserOnlyMentions && !mentionsMe) return

      // spravu zapocitame do zmeskanych
      this.missedMessagesCount++

      // systemova notifikacia s odosielatelom a castou spravy
      const notification = showSystemNotification(channelName, sender, message.text)

      // po kliknuti na notifikaciu sa vratime do aplikacie a otvorime kanal so spravou
      if (notification) {
        notification.onclick = () => {
          window.focus()
          this.selectChannel(channelName)
          notification.close()
        }
      }
    },

    // prevod spravy zo servera na tvar, ktory pouziva zobrazenie sprav (IndexPage)
    convertServerMessage(message) {
      return {
        id: message.id,
        user: message.user,
        text: message.text,
        time: formatTime(message.createdAt),
        // nicky pouzivatelov oznacenych v sprave
        mentions: message.mentions,
      }
    },

    // nacitanie najnovsich sprav kanala zo servera (pri otvoreni kanala)
    async fetchMessages(channelName) {
      const channel = this.channels.find((c) => c.name === channelName)
      if (!channel) return

      try {
        const response = await api.get(`/channels/${channel.id}/messages`)

        const loadedMessages = []
        for (const message of response.data.messages) {
          loadedMessages.push(this.convertServerMessage(message))
        }

        this.messages[channelName] = loadedMessages
        this.hasMoreMessages[channelName] = response.data.hasMore
      } catch {
        notifyError('Nepodarilo sa načítať správy zo servera')
      }
    },

    // nacitanie dalsej davky starsich sprav pre aktualny kanal (infinite scroll)
    // vrati true ak su na serveri este dalsie starsie spravy, inak false
    async loadOlderMessages() {
      const channelName = this.activeChannelName
      const channel = this.channels.find((c) => c.name === channelName)
      const currentMessages = this.messages[channelName] || []

      // ak nemame kanal alebo uz nie su starsie spravy, nie je co nacitat
      if (!channel || !this.hasMoreMessages[channelName] || currentMessages.length === 0) {
        return false
      }

      // id najstarsej nacitanej spravy - server vrati spravy starsie ako tato
      const oldestId = currentMessages[0].id

      try {
        const response = await api.get(`/channels/${channel.id}/messages`, {
          params: { before: oldestId },
        })

        const olderMessages = []
        for (const message of response.data.messages) {
          olderMessages.push(this.convertServerMessage(message))
        }

        // starsie spravy pridame na zaciatok zoznamu
        this.messages[channelName] = olderMessages.concat(this.messages[channelName])
        this.hasMoreMessages[channelName] = response.data.hasMore
        return response.data.hasMore
      } catch {
        notifyError('Nepodarilo sa načítať staršie správy')
        return false
      }
    },

    // funkcia na prepnutie vybraneho kanala
    selectChannel(name) {
      this.activeChannelName = name

      // po rozkliknuti kanala zrusime jeho zvyraznenie
      const channel = this.channels.find((c) => c.name === name)
      if (channel && channel.isHighlighted) {
        channel.isHighlighted = false
        api.post(`/channels/${channel.id}/seen`).catch(() => {
          // ak sa to na serveri nepodari, kanal bude po obnoveni stranky znova zvyrazneny
        })
      }
    },

    // zisti ci je kanal zvyrazneny pre prihlaseneho pouzivatela (pozvanka, ktoru este neotvoril)
    isChannelHighlighted(channelName) {
      const channel = this.channels.find((c) => c.name === channelName)
      if (!channel) return false
      return channel.isHighlighted === true
    },

    // prepne na prvy nezvyrazneny kanal pouzivatela, ak ziadny nezvyrazneny nema tak na prvy kanal
    selectFirstChannel() {
      if (this.myChannels.length > 0) {
        // najprv skusime najst kanal, ktory nie je zvyrazneny (aby sa novy kanal neotvoril automaticky)
        const regularChannel = this.myChannels.find((c) => !this.isChannelHighlighted(c.name))

        if (regularChannel) {
          this.activeChannelName = regularChannel.name
        } else {
          this.activeChannelName = this.myChannels[0].name
        }
      } else {
        this.activeChannelName = ''
      }
    },

    // vytvorenie alebo pridanie sa do kanala cez /join
    async joinChannel(channelName, isPrivate = false) {
      // ocistenie nazvu kanala od mriezky a medzier
      const cleanName = channelName.replace('#', '').trim().toLowerCase()

      if (!cleanName) {
        notifyWarning('Zadajte platny nazov kanala!')
        return
      }

      // nazov kanala nesmie obsahovat medzeru (inak by sa nedal zadat cez /join)
      if (cleanName.includes(' ')) {
        notifyWarning('Názov kanála nesmie obsahovať medzeru!')
        return
      }

      try {
        // odosleme poziadavku na server s nazvom a typom kanala (public alebo private)
        const response = await api.post('/channels/join', {
          name: cleanName,
          type: isPrivate ? 'private' : 'public',
        })

        // po uspesnom pridani alebo vytvoreni znovu nacitame kanaly zo servera
        await this.fetchChannels()

        // prepneme sa do pripojeneho alebo vytvoreneho kanala (spravy sa nacitaju v IndexPage)
        this.selectChannel(cleanName)

        if (response.data.alreadyMember) {
          notifyInfo(response.data.message)
        } else {
          notifySuccess(response.data.message)
        }
      } catch (error) {
        // server vrati 403 ak je kanal sukromny alebo ma pouzivatel ban
        const message = error.response?.data?.message || 'Nepodarilo sa pripojiť do kanála'
        notifyError(message)
      }
    },

    // zrusenie kanala spravcom cez /quit
    async quitChannel(channelName = null) {
      const targetName = channelName || this.activeChannelName
      const channel = this.channels.find((c) => c.name === targetName)

      if (!channel) return

      // kontrola ci je pouzivatel spravca
      if (channel.createdBy !== this.currentUser) {
        notifyError('Iba spravca kanala moze zrusit kanal!')
        return
      }

      try {
        // server zmaze kanal pre vsetkych clenov
        const response = await api.delete(`/channels/${channel.id}`)

        // odstranenie sprav kanala
        delete this.messages[targetName]

        // nacitame kanaly zo servera (ak bol kanal otvoreny, prepne sa na iny)
        await this.fetchChannels()

        // popup sprava Kanal zanikol
        Dialog.create({
          title: 'Kanal zanikol',
          message: response.data.message,
          color: 'negative',
        })
      } catch (error) {
        notifyError(error.response?.data?.message || 'Nepodarilo sa zrušiť kanál')
        // kanal uz mohol zrusit niekto iny, preto obnovime zoznam
        await this.fetchChannels()
      }
    },

    // opustenie členstva cez /cancel alebo tlacidlo
    async cancelChannel(channelName = null) {
      const targetName = channelName || this.activeChannelName
      const channel = this.channels.find((c) => c.name === targetName)

      if (!channel) return

      try {
        // ak je pouzivatel spravca kanala, server kanal zmaze pre vsetkych
        const response = await api.post(`/channels/${channel.id}/leave`)

        if (response.data.channelDeleted) {
          delete this.messages[targetName]
        }

        // nacitame kanaly zo servera (ak bol kanal otvoreny, prepne sa na iny)
        await this.fetchChannels()

        Dialog.create({
          title: response.data.channelDeleted ? 'Kanal zanikol' : 'Opustil si kanal',
          message: response.data.message,
          color: response.data.channelDeleted ? 'negative' : 'warning',
        })
      } catch (error) {
        notifyError(error.response?.data?.message || 'Nepodarilo sa opustiť kanál')
        // kanal uz mohol zrusit niekto iny, preto obnovime zoznam
        await this.fetchChannels()
      }
    },

    // odoslanie spravy do aktualneho kanala - sprava sa ulozi na serveri
    async sendMessage(text) {
      // ak nie je vybrany ziadny kanal (kde je pouzivatel clenom) alebo je text prazdny, nic nespravime
      if (!this.activeChannel || !text || !text.trim()) return

      // v offline stave sa spravy neodosielaju
      if (this.currentUserStatus === 'Offline') {
        notifyWarning('Ste offline, správu nie je možné odoslať')
        return
      }

      // kanal si zapamatame, keby ho pouzivatel pocas odosielania prepol
      const channelName = this.activeChannelName

      try {
        // server spravu ulozi, najde v nej @nickname a vrati ju spat
        const response = await api.post(`/channels/${this.activeChannel.id}/messages`, {
          content: text.trim(),
        })

        // ulozenu spravu pridame na koniec zoznamu sprav kanala
        this.addMessage(channelName, this.convertServerMessage(response.data))
      } catch (error) {
        notifyError(error.response?.data?.message || 'Správu sa nepodarilo odoslať')
      }
    },

    // vyhodenie pouzivatela z verejneho kanala cez /kick
    async kickUser(nickName) {
      if (!this.activeChannel || !nickName) return

      try {
        const response = await api.post(`/channels/${this.activeChannel.id}/kick`, {
          nickname: nickName,
        })

        // nacitame aktualnych clenov, zabanovanych a hlasy
        await this.fetchChannels()

        if (response.data.banned) {
          notifySuccess(response.data.message)
        } else {
          notifyInfo(response.data.message)
        }
      } catch (error) {
        notifyError(error.response?.data?.message || 'Nepodarilo sa vyhodiť používateľa')
        // zoznam clenov mohol byt neaktualny, preto ho obnovime
        await this.fetchChannels()
      }
    },

    // odobratie clena spravcom zo sukromneho kanala
    async revokeUser(nickName) {
      if (!this.activeChannel) {
        return
      }

      if (!nickName) {
        notifyWarning('Zadajte nick používateľa: /revoke @user')
        return
      }

      // /revoke funguje iba v sukromnom kanali
      if (!this.activeChannel.isPrivate || !this.isCurrentAdmin) {
        notifyError('Prikaz /revoke moze pouzit iba spravca kanala a iba v sukromnom kanali!')
        return
      }

      // spravca nemoze odobrat sam seba
      // nicky porovnavame malymi pismenami (@NicK a @nick je ten isty pouzivatel)
      if (nickName.toLowerCase() === this.currentUser) {
        notifyWarning('Nemôžete odobrať sám seba. Na zrušenie kanála použite /quit')
        return
      }

      try {
        // server pouzivatela odoberie z kanala (skontroluje aj ci je clenom)
        const response = await api.post(`/channels/${this.activeChannel.id}/revoke`, {
          nickname: nickName,
        })

        // nacitame aktualnych clenov kanala
        await this.fetchChannels()

        notifySuccess(response.data.message)
      } catch (error) {
        notifyError(error.response?.data?.message || 'Nepodarilo sa odobrať používateľa')
      }
    },

    // pozvanie pouzivatela do aktualneho kanala cez /invite @user
    async inviteUser(nickName) {
      if (!this.activeChannel) {
        return
      }

      if (!nickName) {
        notifyWarning('Zadajte nick používateľa: /invite @user')
        return
      }

      try {
        // server skontroluje ci pouzivatel existuje, ci moze byt pozvany a ci nema ban
        // pozvanemu pouzivatelovi sa kanal ulozi ako zvyrazneny (is_highlighted)
        const response = await api.post(`/channels/${this.activeChannel.id}/invite`, {
          nickname: nickName,
        })

        // nacitame aktualnych clenov kanala (aj zoznam zabanovanych, ak spravca zrusil ban)
        await this.fetchChannels()

        notifySuccess(response.data.message)
      } catch (error) {
        notifyError(error.response?.data?.message || 'Nepodarilo sa pozvať používateľa')
      }
    },
  },
})
