// Боря (xiaomihai) - кот-помощник для сервера кента

const host = process.env.MC_HOST || 'mc.mfiserli.de5.net'
const port = parseInt(process.env.MC_PORT || '42731', 10) // порт из SRV-записи сервера

const OWNER = 'EHOT_EHOTbI4'        // Тимофей - хозяин Бори
const FRIEND = 'EHOTbI4_03rus'      // Рэгзэн - может забрать кота с разрешения хозяина
const KNOWN = ['danilka']           // Danilka - свой, может просить ресы/добычу

const FRIENDLY = new Set([OWNER.toLowerCase(), FRIEND.toLowerCase(), ...KNOWN.map(n => n.toLowerCase())])

module.exports = {
  name: 'xiaomihai',
  host,
  port,
  owner: OWNER,           // хозяин - кот привязан к нему
  friend: FRIEND,         // Рэгзэн - только с разрешения хозяина
  friendName: 'Рэгзэн',
  known: KNOWN,           // Danilka и другие свои
  FRIENDLY,               // никого из них не атаковать

  runMinutes: parseInt(process.env.RUN_MINUTES || '240', 10),

  groqKey: process.env.GROQ_API_KEY || '', // секрет GitHub - НЕ хранить в коде!

  mine: {
    searchDistance: 24,   // недалеко - не убегать в пещеры
    yBand: 5,             // добывать только рядом по высоте (не нырять вниз)
    defaultCount: 32,     // если не сказали сколько - спросит
    maxTotal: 128         // максимум 2 стака
  },

  follow: {
    distance: 2.2
  }
}
