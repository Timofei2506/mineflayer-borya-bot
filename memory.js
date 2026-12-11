'use strict'

// Локальная память Бори (JSON). Храним: хозяина, настройки, важные события,
// последнюю позицию хозяина. Секреты и пароли здесь НЕ храним никогда.

const fs = require('fs')
const path = require('path')

const DATA_DIR = path.join(__dirname, 'data')
const FILE = path.join(DATA_DIR, 'memory.json')

const EMPTY = {
  owner: { name: null, uuid: null },
  prefs: {},
  lastState: null,
  lastOwnerPos: null,
  events: [],
  counters: { chats: 0, mines: 0, starts: 0 }
}

function load () {
  try {
    if (fs.existsSync(FILE)) {
      return Object.assign({}, JSON.parse(JSON.stringify(EMPTY)), JSON.parse(fs.readFileSync(FILE, 'utf8')))
    }
  } catch (e) {
    console.log('[memory] не смог прочитать память: ' + e.message)
  }
  return JSON.parse(JSON.stringify(EMPTY))
}

function save (mem) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
    if (Array.isArray(mem.events) && mem.events.length > 200) mem.events = mem.events.slice(-200)
    fs.writeFileSync(FILE, JSON.stringify(mem, null, 2))
  } catch (e) {
    console.log('[memory] не смог сохранить память: ' + e.message)
  }
}

function noteEvent (mem, text) {
  try {
    mem.events.push({ t: Date.now(), text })
    if (mem.events.length > 200) mem.events = mem.events.slice(-200)
  } catch (e) { /* память не критична */ }
}

module.exports = { load, save, noteEvent }
