'use strict'

// Боря (xiaomihai) - кот-помощник. Милый и забавный!
// - следует за хозяином; Рэгзэн может забрать его "за мной" - но кот СПРАШИВАЕТ разрешения у хозяина
// - добывает ресы по просьбе: "боря, добудь дерево" -> "сколько?" -> столько (максимум 2 стака)
// - защищается, сам надевает лучшую броню, отдаёт ресы, рассказывает что у него есть

const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
const toolPlugin = require('mineflayer-tool').plugin
const collectBlockPlugin = require('mineflayer-collectblock').plugin
const memory = require('./memory')

const STONE_SET = new Set(['stone', 'deepslate', 'granite', 'diorite', 'andesite', 'tuff', 'cobblestone', 'cobbled_deepslate'])
const DIRT_SET = new Set(['dirt', 'coarse_dirt', 'rooted_dirt', 'podzol', 'mycelium', 'grass_block', 'mud'])
const SAND_SET = new Set(['sand', 'red_sand', 'gravel', 'sandstone', 'red_sandstone'])
const KIND_LABEL = { wood: 'дерево', stone: 'камень', dirt: 'землю', sand: 'песок' }

const HOSTILES = new Set([
  'zombie', 'skeleton', 'spider', 'creeper', 'enderman', 'witch', 'drowned', 'pillager',
  'vindicator', 'phantom', 'slime', 'cave_spider', 'husk', 'stray', 'zombie_villager',
  'silverfish', 'blaze', 'ghast', 'hoglin', 'piglin', 'piglin_brute', 'zombified_piglin',
  'wither_skeleton', 'guardian', 'evoker', 'ravager', 'breeze', 'bogged', 'warden'
])

const RU_ITEMS = {
  oak_log: 'дуб', spruce_log: 'ель', birch_log: 'берёза', jungle_log: 'акация-джунгли',
  acacia_log: 'акация', dark_oak_log: 'тёмный дуб', mangrove_log: 'мангровое дерево',
  cherry_log: 'сакура', pale_oak_log: 'бледный дуб', log: 'брёвна', wood: 'дерево',
  cobblestone: 'булыжник', stone: 'камень', deepslate: 'глубинный сланец', cobbled_deepslate: 'булыжник из глубинного сланца',
  dirt: 'земля', grass_block: 'дерн', sand: 'песок', red_sand: 'красный песок', gravel: 'гравий',
  coal: 'уголь', raw_iron: 'сырое железо', raw_gold: 'сырое золото', raw_copper: 'сырая медь',
  iron_ingot: 'железо', gold_ingot: 'золото', copper_ingot: 'медь', diamond: 'алмаз', emerald: 'изумруд',
  stick: 'палки', apple: 'яблоко', bread: 'хлеб', torch: 'факел', coal_ore: 'угольная руда',
  iron_ore: 'железная руда', gold_ore: 'золотая руда', diamond_ore: 'алмазная руда',
  rotten_flesh: 'гнилая плоть', bone: 'кости', string: 'нити', gunpowder: 'порох',
  arrow: 'стрелы', feather: 'перья', leather: 'кожа', wheat: 'пшеница', carrot: 'морковь',
  potato: 'картофель', egg: 'яйцо', flint: 'кремень', clay_ball: 'комок глины'
}

function ruName (name, count) {
  const base = RU_ITEMS[name] || name.replace(/_/g, ' ')
  return count > 1 ? `${base} (${count})` : base
}

function matcherFor (kind) {
  if (kind === 'wood') return (b) => b && (b.name.endsWith('_log') || b.name.endsWith('_wood') || b.name.endsWith('_stem') || b.name.endsWith('_hyphae'))
  if (kind === 'stone') return (b) => b && STONE_SET.has(b.name)
  if (kind === 'dirt') return (b) => b && DIRT_SET.has(b.name)
  if (kind === 'sand') return (b) => b && SAND_SET.has(b.name)
  return (b) => b && b.name.includes(kind)
}

function kindFromWord (w) {
  const s = (w || '').replace(/[^a-zа-яё_]/gi, '').toLowerCase()
  if (/дерев|дров|брев|лог/.test(s)) return 'wood'
  if (/камн|каме/.test(s)) return 'stone'
  if (/земл|грунт/.test(s)) return 'dirt'
  if (/песок|песч|гравий/.test(s)) return 'sand'
  return s || 'stone'
}

function parseCount (msg, max) {
  let m = msg.match(/(\d+)\s*стак/)
  let n = m ? parseInt(m[1], 10) * 64 : (msg.match(/(\d+)/) ? parseInt(msg.match(/(\d+)/)[1], 10) : null)
  if (n === null) return null
  return Math.max(1, Math.min(max, n))
}

function keepItem (name) {
  return name.includes('pickaxe') || name.includes('axe') || name.includes('shovel') ||
    name.includes('sword') || name.includes('totem') ||
    name.includes('helmet') || name.includes('chestplate') || name.includes('leggings') || name.includes('boots')
}

const ARMOR_TIER = { netherite: 6, diamond: 5, iron: 4, chain: 3, golden: 2, gold: 2, leather: 1, turtle: 4 }
const ARMOR_SLOT = { helmet: 'head', chestplate: 'torso', leggings: 'legs', boots: 'feet' }

function armorScore (item) {
  for (const [tier, val] of Object.entries(ARMOR_TIER)) {
    if (item.name.includes(tier)) return val * 10
  }
  return 1
}

function sleep (ms) { return new Promise((r) => setTimeout(r, ms)) }

// Правильный таймаут: НЕ засчитывать своё ожидание как успех, гасить поздние отказы,
// и по таймауту отменять зависшую задачу
function withTimeout (p, ms, onTimeout) {
  p.catch(() => {}) // поздний отказ не должен ронять процесс
  return Promise.race([
    p.then(() => 'ok'),
    sleep(ms).then(() => 'timeout')
  ]).then((r) => {
    if (r !== 'ok') {
      try { if (onTimeout) onTimeout() } catch (e) {}
      throw new Error(`timeout ${ms}ms`)
    }
  })
}

function makeBorya (cfg, version, endAt) {
  let lastBot = null
  function spawnBot () {
    if (Date.now() > endAt) return

    // СТАРОГО бота убиваем ДО нового входа - иначе двойной вход ("logged in from another location")
    if (lastBot) {
      try { lastBot.removeAllListeners() } catch (e) {}
      try { lastBot.quit('reconnect') } catch (e) {}
      try { if (lastBot._client) lastBot._client.end() } catch (e) {}
      lastBot = null
    }

    const bot = mineflayer.createBot({
      host: cfg.host,
      port: cfg.port,
      username: cfg.name,
      version,
      auth: 'offline',
      hideErrors: true
    })
    lastBot = bot

    // ===== Совместимость с современными серверами (1.20.3+ / 26.x) =====
    try {
      bot._client.removeAllListeners('add_resource_pack')
      bot._client.removeAllListeners('resource_pack_send')
      const answerPack = (data) => {
        try {
          const uuid = data && data.uuid
          if (uuid !== undefined && uuid !== null) {
            bot._client.write('resource_pack_receive', { uuid, result: 0 })
            bot._client.write('resource_pack_receive', { uuid, result: 3 })
          } else {
            bot._client.write('resource_pack_receive', { result: 0 })
            bot._client.write('resource_pack_receive', { result: 3 })
          }
        } catch (e) { /* не смог ответить */ }
      }
      bot._client.on('add_resource_pack', answerPack)
      bot._client.on('resource_pack_send', answerPack)
      bot._client.on('keep_alive', (data) => {
        if (bot._client.state === 'configuration') {
          try { bot._client.write('keep_alive', data) } catch (e) {}
        }
      })
      bot._client.on('code_of_conduct', () => {
        try { bot._client.write('accept_code_of_conduct', {}) } catch (e) {}
      })
      bot._client.on('ping', (data) => {
        if (bot._client.state === 'configuration') {
          try { bot._client.write('pong', { id: data.id }) } catch (e) {}
        }
      })
    } catch (e) { /* старые версии протокола */ }

    bot.loadPlugin(pathfinder)
    bot.loadPlugin(toolPlugin)
    bot.loadPlugin(collectBlockPlugin)

    // Костыль: на 1.21.5+ item.enchants возвращает объект, а mineflayer при копании ждёт массив
    function normalizeEnchants (item) {
      try {
        const raw = (item.componentMap && item.componentMap.has('enchantments'))
          ? item.componentMap.get('enchantments').data
          : item.enchants
        if (Array.isArray(raw)) return raw
        if (raw && typeof raw === 'object') {
          const levels = raw.levels || raw
          return Object.entries(levels).map(([name, lvl]) => ({ name: String(name).replace('minecraft:', ''), lvl }))
        }
      } catch (e) { /* не разобрали */ }
      return []
    }
    function installDigPatch () {
      if (bot.__enchPatch || typeof bot.dig !== 'function') return
      bot.__enchPatch = true
      const origDig = bot.dig.bind(bot)
      bot.dig = function (block, ...rest) {
        try {
          for (const item of Object.values(bot.inventory.slots)) {
            if (item && !Array.isArray(item.enchants)) {
              Object.defineProperty(item, 'enchants', {
                value: normalizeEnchants(item),
                writable: true,
                configurable: true
              })
            }
          }
        } catch (e) { /* не смог нормализовать */ }
        return origDig(block, ...rest)
      }
    }

    // ---------- состояние ----------
    const state = {
      follow: 'owner',          // 'owner' | 'friend' | null
      busy: false,              // идёт добыча
      mineStop: false,
      sleeping: false,          // режим сна
      mode: 'FOLLOWING',        // FOLLOWING | IDLE | WORKING | RETURNING | SLEEPING
      pendingMine: null,        // { kind, asker, until }
      pendingPermit: null,      // { until }
      lastAttack: 0
    }

    // ---------- память (JSON, data/memory.json) ----------
    const mem = memory.load()
    mem.counters.starts = (mem.counters.starts || 0) + 1
    memory.noteEvent(mem, 'старт')
    const memSave = () => {
      try {
        const op = findPlayer(cfg.owner)
        if (op) {
          mem.owner = { name: cfg.owner, uuid: op.uuid || mem.owner.uuid || null }
          if (op.entity && op.entity.position) {
            const p = op.entity.position
            mem.lastOwnerPos = { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) }
          }
        }
        mem.lastState = state.mode
      } catch (e) { /* память не критична */ }
      memory.save(mem)
    }
    setInterval(memSave, 60000)
    const lastChatAt = {} // анти-спам по игрокам

    // ---------- ИИ (Groq, опционально) ----------
    console.log(`[${cfg.name}] groq: ${cfg.groqKey ? 'ключ найден' : 'КЛЮЧ НЕ НАЙДЕН - отвечаю заготовками'}`)
    const groqCall = async (messages, maxTokens = 400) => {
      if (!cfg.groqKey) return null
      for (const model of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']) {
        try {
          const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.groqKey}` },
            body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.85 })
          })
          if (!res.ok) continue
          const data = await res.json()
          const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content
          if (text && text.trim()) return text.trim()
        } catch (e) { /* пробуем следующую модель */ }
      }
      return null
    }

    const groqAnswer = async (question, asker) => {
      const sys = 'Ты - Боря, дружелюбный кот-компаньон в Minecraft (ник xiaomihai) на сервере выживания. Хозяин - Тимофей (EHOT_EHOTbI4); также общаешься с Рэгзэном и Данькой. Ты кот: мурлычешь, шутишь, иногда мяукаешь, весёлый, добрый и дерзкий. Умеешь отвечать ВООБЩЕ НА ВСЁ: любые вопросы, шутки, помощь по игре, идеи для стройки, поддержка, болтовня. Отвечай ПО-РУССКИ, коротко (одно-два предложения, до 160 символов). Без мата.'
      return groqCall([
        { role: 'system', content: sys },
        { role: 'user', content: `${asker}: ${question}` }
      ], 400)
    }

    const catSay = (msg) => { try { bot.chat(`[Боря] ${msg}`) } catch (e) {} }
    const MEOWS = [
      'Мяу~ Кто-то сказал "рыба"?.. Нет? Ладно.',
      '*потягивается* Мурр...',
      '*чистит лапку* Мяу-мяу.',
      '*смотрит в окно* ...мяу.',
      'Мррр, а где мои мышки?',
      '*шевелит ушами* Мяу?'
    ]

    // ---------- поиск владельца/друга ----------
    function findPlayer (nick) {
      return Object.values(bot.players || {}).find(
        (p) => p && p.username && p.username.toLowerCase() === nick.toLowerCase()
      )
    }

    // ---------- передвижение ----------
    async function safeGoto (goal, timeoutMs) {
      let timer
      const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs) })
      try {
        await Promise.race([bot.pathfinder.goto(goal).catch(() => {}), timeout])
      } finally {
        clearTimeout(timer)
        try { bot.pathfinder.setGoal(null) } catch (e) {}
      }
    }

    // Своя цель: упор по XZ с контролем высоты (обычный GoalNearXZ принимает ЛЮБУЮ высоту -
    // бот может «дойти» в подвал под точкой; GoalNear по 3D не достижим на ступенях)
    class GoalXZNear {
      constructor (x, y, z, range, yTol = 2.5) {
        this.x = Math.floor(x)
        this.y = y
        this.z = Math.floor(z)
        this.rangeSq = range * range
        this.yTol = yTol
      }

      heuristic (node) {
        const dx = this.x - node.x
        const dz = this.z - node.z
        const dy = this.y - node.y
        return Math.sqrt(dx * dx + dz * dz) + Math.abs(dy) * 0.5
      }

      isEnd (node) {
        const dx = this.x - node.x
        const dz = this.z - node.z
        return (dx * dx + dz * dz) <= this.rangeSq && Math.abs(node.y - this.y) <= this.yTol
      }

      hasChanged () { return false }

      isValid () { return true }
    }

    // Движение к точке БЕЗ постоянных сбросов пути.
    // ГЛАВНОЕ: пока бот идёт или прыгает - цель НЕ трогаем! Сброс цели в середине прыжка
    // = бот никогда не залезет ни на блок, ни по ступенькам (это и ломало навигацию).
    const nav = { key: null, goalPos: null, goalSetAt: 0, lastPos: null, stillSince: 0 }
    function moveTo (key, target, range, driftMax = 5) {
      const now = Date.now()
      const drift = !nav.goalPos ? 999
        : Math.abs(nav.goalPos.x - target.x) + Math.abs(nav.goalPos.z - target.z)
      const keyChanged = nav.key !== key
      if (!keyChanged && drift <= driftMax) return // цель почти та же - путь не трогаем

      const pos = bot.entity.position
      const moving = nav.lastPos && pos.distanceTo(nav.lastPos) > 0.1
      nav.lastPos = pos.clone()
      if (moving) {
        nav.stillSince = 0
      } else if (!nav.stillSince) {
        nav.stillSince = now
      }
      const stillFor = nav.stillSince ? now - nav.stillSince : 0

      if (!keyChanged) {
        // бот в движении (идёт/прыгает) - не мешаем, пока цель не уехала далеко
        if (moving && drift < 6 && now - (nav.goalSetAt || 0) < 4000) return
        // бот стоит, но ещё НЕ дошёл до старой цели - возможно прыгает/преодолевает, ждём до 3с
        const distToGoal = nav.goalPos
          ? Math.hypot(pos.x - nav.goalPos.x, pos.z - nav.goalPos.z)
          : 999
        if (distToGoal > 1.5 && stillFor < 3000) return
      }

      nav.key = key
      nav.goalPos = { x: target.x, y: target.y, z: target.z }
      nav.goalSetAt = now
      try {
        bot.pathfinder.setGoal(new GoalXZNear(target.x, target.y, target.z, range), false)
      } catch (e) { /* не готов */ }
    }

    let followStillSince = 0
    let followLastPos = null
    let stuckAlertAt = 0
    const followLoop = setInterval(() => {
      if (Date.now() > endAt) return
      if (!bot.entity || state.busy) return
      if (state.sleeping) { state.mode = 'SLEEPING'; return } // спит - не двигается
      const target = state.follow === 'friend' ? findPlayer(cfg.friend) : findPlayer(cfg.owner)
      const te = target && target.entity ? target.entity : null
      if (!te || !te.position) { state.mode = 'IDLE'; return }
      const pos = bot.entity.position
      const d = pos.distanceTo(te.position)
      if (d > cfg.follow.distance + 0.6) {
        state.mode = d > 15 ? 'RETURNING' : 'FOLLOWING'
        bot.pathfinder.movements.canDig = false // не рвать землю при ходьбе
        moveTo('follow', te.position, cfg.follow.distance)
        // анти-зависание: долго стоим на месте - прыгаем и перестраиваем путь
        const moving = followLastPos && pos.distanceTo(followLastPos) > 0.1
        if (moving) {
          followStillSince = 0
        } else if (!followStillSince) {
          followStillSince = Date.now()
        }
        const stillFor = followStillSince ? Date.now() - followStillSince : 0
        if (stillFor > 6000) {
          followStillSince = Date.now()
          nav.key = null // заставить перестроить путь
          try {
            bot.setControlState('jump', true)
            setTimeout(() => { try { bot.setControlState('jump', false) } catch (e) {} }, 350)
          } catch (e) { /* не смог прыгнуть */ }
        }
        if (stillFor > 25000 && Date.now() - stuckAlertAt > 60000) {
          stuckAlertAt = Date.now()
          catSay(`Мурр, я застрял и не могу дойти! Помоги мне, хозяин! *жалобно мяукает*`)
        }
      } else {
        followStillSince = 0
        setGoalKey('idle')
      }
      followLastPos = pos.clone()
    }, 1400)

    function setGoalKey (key) {
      if (nav.key === key) return
      nav.key = key
      nav.goalPos = null
      try { bot.pathfinder.setGoal(null) } catch (e) {}
    }

    // ---------- броня: надеть лучшую что есть ----------
    async function autoEquipBest () {
      try {
        const items = bot.inventory.items()
        for (const [key, slot] of Object.entries(ARMOR_SLOT)) {
          const candidates = items.filter((i) => i.name.includes(key) && Object.keys(ARMOR_TIER).some((t) => i.name.includes(t)))
          if (candidates.length === 0) continue
          const worn = bot.inventory.slots[bot.getEquipmentDestSlot(slot)]
          const best = candidates.reduce((a, b) => armorScore(b) > armorScore(a) ? b : a)
          if (!worn || armorScore(best) > armorScore(worn)) {
            try {
              await bot.equip(best, slot)
              catSay(`Мяу! Надел ${ruName(best.name, 1)} - теперь я стильный кот!`)
            } catch (e) { /* не тот слот */ }
          }
        }
      } catch (e) { /* не смог */ }
    }

    // ---------- самозащита ----------
    function nearestHostile (range) {
      let best = null
      let bestD = range
      for (const e of Object.values(bot.entities)) {
        if (!e || !e.position || e === bot.entity) continue
        const isMobHostile = e.kind === 'Hostile mobs' || HOSTILES.has(e.name)
        const isAttacker = e.username && !cfg.FRIENDLY.has(e.username.toLowerCase()) && e.health !== undefined && false
        if (!isMobHostile && !isAttacker) continue
        const d = bot.entity.position.distanceTo(e.position)
        if (d < bestD) { bestD = d; best = e }
      }
      return best
    }

    const combatLoop = setInterval(() => {
      if (!bot.entity || Date.now() > endAt) return
      const target = nearestHostile(4.5)
      if (!target) return
      const d = bot.entity.position.distanceTo(target.position)
      const now = Date.now()
      if (d <= 4.2 && now - state.lastAttack > 900) {
        state.lastAttack = now
        // достать лучшее оружие
        const items = bot.inventory.items()
        const sword = items.find((i) => i.name.includes('sword'))
        const axe = items.find((i) => i.name.includes('axe'))
        const weapon = sword || axe
        if (weapon && (!bot.heldItem || !bot.heldItem.name.includes('sword')) && (!bot.heldItem || !bot.heldItem.name.includes('axe'))) {
          bot.equip(weapon, 'hand').catch(() => {})
        }
        try {
          bot.attack(target)
        } catch (e) { /* не достал */ }
      }
      // подойти ближе если далеко
      if (d > 3 && !state.busy) {
        moveTo('fight', target.position, 2)
      }
    }, 450)

    // ---------- добыча ----------
    async function mineBatch (kind, need) {
      installDigPatch()
      bot.pathfinder.movements.canDig = true // при добыче копать можно
      const label = KIND_LABEL[kind] || kind

      // камень без кирки НЕ падает - лучше сразу честно сказать, чем зависнуть
      const hasPickaxe = bot.inventory.items().some((i) => i.name.includes('pickaxe'))
      if (kind === 'stone' && !hasPickaxe) {
        catSay(`Мурр, для камня мне нужна кирка! Без неё камень не падает... Дай кирку, я всё накопаю!`)
        return
      }

      state.busy = true
      state.mineStop = false
      const startY = bot.entity ? bot.entity.position.y : 0
      catSay(`Мяу! Копаю ${label}, цель ${need} шт. Не мешайте, я работаю!`)
      const matcher = matcherFor(kind)
      const mineDeadline = Date.now() + 90000 // максимум полторы минуты на запрос
      let done = 0
      let fails = 0
      while (!state.mineStop && done < need && bot.entity && Date.now() < endAt && Date.now() < mineDeadline) {
        // упал в яму/пещеру - прекращаем, чтобы не копать себе глубже
        if (bot.entity.position.y < startY - 4) {
          catSay(`Ой-ой, я упал вниз! Вылезаю обратно... *тревожно мяукает*`)
          moveTo('climb-out', { x: bot.entity.position.x, y: startY, z: bot.entity.position.z }, 1.5)
          await sleep(6000)
          if (bot.entity.position.y < startY - 3) {
            catSay(`Мурр, сам не вылезу! Помоги мне, хозяин!`)
            break
          }
        }
        // ищем ближайшие блоки РЯДОМ и на нашем уровне - не уходим в пещеры
        const botPos = bot.entity.position
        const all = bot.findBlocks({ matching: matcher, maxDistance: cfg.mine.searchDistance, count: 24 }) || []
        const positions = all
          .filter((p) => Math.abs(p.y - startY) <= cfg.mine.yBand)
          .sort((a, b) => a.distanceTo(botPos) - b.distanceTo(botPos))
          .slice(0, 4)
        if (positions.length === 0) {
          catSay(`Мурр, ${label} рядом не вижу... Отведи меня туда, где есть!`)
          break
        }
        let progress = false
        for (const pos of positions) {
          if (state.mineStop || done >= need) break
          const block = bot.blockAt(pos)
          if (!block || !matcher(block)) continue
          try {
            await withTimeout(
              new Promise((resolve, reject) => bot.tool.equipForBlock(block, {}, (err) => err ? reject(err) : resolve())),
              5000
            ).catch(() => { /* без инструмента тоже попробуем */ })
          } catch (e) { /* не смог взять инструмент */ }
          try {
            // БЕЗ ignoreNoPath: недостижимый блок отпадает СРАЗУ, а не висит
            await withTimeout(
              bot.collectBlock.collect(block),
              12000, // быстро проваливаемся, если что-то не так
              () => { try { bot.collectBlock.cancelTask() } catch (e) {} }
            )
            progress = true
            fails = 0
            done++
            if (done % 12 === 0) catSay(`${label}: уже ${done} из ${need}! *пыхтит*`)
          } catch (e) {
            fails++
            console.log(`[${cfg.name}] не смог сломать ${block.name}: ${e.message}`)
            if (fails >= 2) break // что-то мешает - не крутимся
          }
        }
        if (!progress || fails >= 2) break
      }
      state.busy = false
      await autoEquipBest()
      if (done === 0) {
        catSay(`Мурр, что-то мне мешает... Я застрял! Помоги мне, хозяин! *жалобно мяукает*`)
      } else {
        catSay(`Готово-о! Добыл ${done} шт (${label}). Скажи "дай" - высыплю добычу к тебе лапками!`)
      }
    }

    // ---------- отдать ресы ----------
    async function deliver (toNick) {
      state.busy = true // follow не мешает
      try {
        const player = findPlayer(toNick)
        const pe = player && player.entity ? player.entity : null
        if (!pe || !pe.position) {
          catSay(`Мурр, не вижу тебя... Подойди ко мне!`)
          state.busy = false
          return
        }
        await safeGoto(new goals.GoalNear(pe.position.x, pe.position.y, pe.position.z, 2), 15000)
        let dropped = 0
        for (const item of bot.inventory.items()) {
          if (keepItem(item.name)) continue
          try {
            await bot.tossStack(item)
            dropped++
          } catch (e) { /* не вышло */ }
        }
        catSay(`Мяу! Высыпал ${dropped} стак(ов) к твоим ногам. Держи, хозяин ресов!`)
      } catch (e) {
        catSay('Мяу, не смог подойти... Попробуй ещё раз!')
      }
      state.busy = false
    }

    // ---------- инвентарь ----------
    function inventoryReport () {
      const items = bot.inventory.items()
      const counts = {}
      for (const i of items) {
        counts[i.name] = (counts[i.name] || 0) + i.count
      }
      const entries = Object.entries(counts)
      if (entries.length === 0) {
        catSay('Мяу! У меня пусто... Я ещё ничего не добыл!')
        return
      }
      const parts = entries.slice(0, 8).map(([name, cnt]) => ruName(name, cnt))
      const more = entries.length > 8 ? ` ...и ещё ${entries.length - 8} видов` : ''
      catSay(`Мяу, вот что у меня есть: ${parts.join(', ')}${more}`)
    }

    // ---------- события ----------
    bot.once('spawn', () => {
      console.log(`[${cfg.name}] Боря вошёл в игру! Мяу!`)
      const movements = new Movements(bot)
      movements.canDig = true
      movements.allow1by1towers = false
      movements.allowFreeMotion = false
      bot.pathfinder.setMovements(movements)
      if (bot.collectBlock) bot.collectBlock.movements = movements
      installDigPatch()
      setTimeout(() => {
        autoEquipBest()
        catSay(`Мяу-мяу! Я Боря, кот-помощник! Готов служить, хозяин! *мурлычет*`)
      }, 2500)
    })

    bot.on('kicked', (reason) => console.log(`[${cfg.name}] кикнут: ${JSON.stringify(reason).slice(0, 120)}`))

    // Надёжное переподключение: на ЛЮБОЙ сбой (сервер выключен, троттлинг, зависший логин).
    // Aternos не любит частые попытки - между заходами ждём 30-75 секунд.
    let closed = false
    function scheduleReconnect (reason) {
      if (closed) return
      closed = true
      try { bot.removeAllListeners() } catch (e) {}
      console.log(`[${cfg.name}] вышел из игры (${reason})`)
      if (Date.now() < endAt) {
        const wait = 30000 + Math.floor(Math.random() * 45000)
        console.log(`[${cfg.name}] переподключение через ${Math.round(wait / 1000)} сек...`)
        setTimeout(spawnBot, wait)
      }
    }
    bot.on('error', (err) => {
      console.log(`[${cfg.name}] ошибка: ${err.message}`)
      scheduleReconnect('ошибка: ' + err.message)
    })
    bot.on('end', (reason) => scheduleReconnect(reason || 'end'))

    // Watchdog: если не вошли в игру за 90 секунд (зависший логин) - пробуем заново
    const watchdog = setTimeout(() => {
      if (!bot.entity) scheduleReconnect('watchdog: не вошёл за 90 сек')
    }, 90000)
    bot.once('spawn', () => clearTimeout(watchdog))

    // болтливый кот
    setInterval(() => {
      if (!bot.entity || Date.now() > endAt || state.busy) return
      if (Math.random() < 0.3) catSay(MEOWS[Math.floor(Math.random() * MEOWS.length)])
    }, 12 * 60 * 1000)

    // ---------- команды ----------
    bot.on('chat', (username, message) => {
      const from = (username || '').toLowerCase()
      if (from === (cfg.name || '').toLowerCase()) return // свои сообщения не слушаем!
      const isOwner = from === cfg.owner.toLowerCase()
      const isFriend = from === cfg.friend.toLowerCase()
      const isKnown = isOwner || isFriend || cfg.known.some((n) => n.toLowerCase() === from)
      const msg = message.toLowerCase().trim()

      // анти-спам: не чаще одной команды в 1.2 секунды (ответы на вопросы Бори - без лимита)
      const nowMs = Date.now()
      if (!state.pendingMine && !state.pendingPermit) {
        if (lastChatAt[from] && nowMs - lastChatAt[from] < 1200) return
        lastChatAt[from] = nowMs
      }
      mem.counters.chats = (mem.counters.chats || 0) + 1

      // 1) хозяин отвечает на разрешение
      if (state.pendingPermit && isOwner && Date.now() < state.pendingPermit.until) {
        if (/(можно|да|пусть|ага|угу|конечно)/u.test(msg)) {
          state.pendingPermit = null
          state.follow = 'friend'
          catSay(`Мяу-мяу! Хозяин разрешил! Иду за Рэгзэном! *прыгает*`)
          return
        }
        if (/(нельзя|нет|не\s+надо|не\s+пойдёшь)/u.test(msg)) {
          state.pendingPermit = null
          catSay(`Мурр... Хозяин не разрешил. Сорри, Рэгзэн, я остаюсь!`)
          return
        }
      }

      // 2) ответ на "сколько добыть?"
      if (state.pendingMine && from === state.pendingMine.asker && Date.now() < state.pendingMine.until) {
        if (/\d/.test(msg)) {
          const n = parseCount(msg, cfg.mine.maxTotal)
          const kind = state.pendingMine.kind
          state.pendingMine = null
          if (n) mineBatch(kind, n).catch((e) => console.log(`[${cfg.name}] ошибка добычи: ${e.message}`))
          return
        }
        // не число и не команда - мягко напоминаем
        if (!/(хватит|стоп|стой|прекрати|дай|принеси|отдай|за\s+мной|ко\s+мне|вернись|что\s+у\s+тебя|инвартарь|инвентарь)/u.test(msg)) {
          catSay(`Мяу, мне нужно ЧИСЛО - сколько добыть? Напиши циферками!`)
          return
        }
      }

      // 3) хозяин зовёт - идти к нему (всегда!)
      if (isOwner && /(ко\s+мне|вернись|стой\s+со\s+мной|подойди|иди\s+сюда)/u.test(msg)) {
        state.follow = 'owner'
        state.mineStop = true
        catSay(`Мяу! Иду к хозяину!`)
        return
      }

      // 4) Рэгзэн отпускает кота
      if (isFriend && /(вернись\s+к\s+хозяину|свободен|отпускай|гуляй\s+сам|возвращайся)/u.test(msg)) {
        state.follow = 'owner'
        state.mineStop = true
        catSay(`Мяу! Возвращаюсь к хозяину!`)
        return
      }

      // 5) "за мной"
      if (/(за\s+мной|иди\s+за\s+мной|следуй\s+за\s+мной|пойдём\s+со\s+мной|за\s+мной)/u.test(msg)) {
        if (isOwner) {
          state.follow = 'owner'
          state.mineStop = true
          catSay(`Мяу! Иду за хозяином! *хвост трубой*`)
          return
        }
        if (isFriend) {
          state.pendingPermit = { until: Date.now() + 60000 }
          catSay(`Мурр-мурр, хозяиин! Рэгзэн зовёт меня погулять. Можно мне к нему? Напиши "можно" или "нельзя"!`)
          return
        }
      }

      // 6) стоп
      if (/(хватит|стоп|стой|закончил|прекрати|перестань|отбой)/u.test(msg)) {
        state.mineStop = true
        state.pendingMine = null
        state.pendingPermit = null
        catSay(`Мяу, понял! Прекращаю!`)
        return
      }

      // 7) дай ресы
      if (isKnown && (/(^|\s)(дай|принеси|отдай|сюда|брось)(\s|$)/u.test(msg) || /подойди\s+ко\s+мне/.test(msg))) {
        deliver(username)
        return
      }

      // 8) что у тебя есть
      if (isKnown && /(что\s+у\s+тебя\s+есть|инвентарь|что\s+есть|покажи|что\s+несёшь|что\s+у\s+тебя)/u.test(msg)) {
        inventoryReport()
        return
      }

      // 9) добыча: "боря, добудь дерево [N]"
      const mineMatch = msg.match(/(?:добудь|накопай|наруби|сруби|надуби|достань|копай)\s+([а-яёa-z_]+)/u)
      if (mineMatch && isKnown) {
        const kind = kindFromWord(mineMatch[1])
        const n = parseCount(msg, cfg.mine.maxTotal)
        if (n) {
          mineBatch(kind, n).catch((e) => console.log(`[${cfg.name}] ошибка добычи: ${e.message}`))
        } else {
          state.pendingMine = { kind, asker: from, until: Date.now() + 60000 }
          const label = KIND_LABEL[kind] || kind
          catSay(`Мяу! Сколько ${label} добыть? Напиши число (максимум ${cfg.mine.maxTotal} - это 2 стака!)`)
        }
        return
      }

      // 9а) помощь - список команд
      if (isKnown && /(помощь|помоги\s+разобраться|help|команды|что\s+ты\s+умеешь|умеешь)/u.test(msg)) {
        catSay('Мяу! Команды: "иди ко мне", "за мной", "стой/стоп", "добудь дерево 32", "дай ресы", "инвентарь", "статус", "спи", "проснись". *машет хвостом*')
        return
      }

      // 9б) статус / где я / как дела
      if (isKnown && /(статус|ты\s+где|где\s+ты|как\s+дела|как\s+ты|что\s+с\s+тобой)/u.test(msg)) {
        const p = bot.entity && bot.entity.position
        const hp = bot.health != null ? Math.round(bot.health) : '?'
        const food = bot.food != null ? bot.food : '?'
        const mode = state.sleeping ? 'сплю' : (state.busy ? 'работаю' : (state.follow ? 'иду за хозяином' : 'сижу на месте'))
        const dist = (p && mem.lastOwnerPos) ? Math.round(Math.hypot(p.x - mem.lastOwnerPos.x, p.z - mem.lastOwnerPos.z)) : null
        catSay(`Мяу! ${mode}. Здоровье ${hp}, еда ${food}. ${p ? `Я на ${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}` : ''}${dist != null ? ` (до хозяина ${dist} блоков)` : ''}. Мурр!`)
        return
      }

      // 9в) сон (только хозяин)
      if (isOwner && /(спи|усн[ие]|засыпай|отдыхай|поспи|сон\b|sleep)/u.test(msg)) {
        state.sleeping = true
        state.mode = 'SLEEPING'
        state.mineStop = true
        state.pendingMine = null
        state.follow = null
        try { bot.pathfinder.setGoal(null) } catch (e) {}
        memory.noteEvent(mem, 'сон по команде хозяина')
        memSave()
        catSay('Мяу... *зевает* Спокойной ночи! Разбуди словом "проснись".')
        return
      }

      // 9г) пробуждение (только хозяин)
      if (isOwner && /(проснись|вставай|просыпайся|активируйся|wake)/u.test(msg)) {
        state.sleeping = false
        state.mode = 'FOLLOWING'
        state.follow = 'owner'
        memory.noteEvent(mem, 'пробуждение по команде хозяина')
        memSave()
        catSay('Мяу-мяу! Проснулся! *потягивается* Готов к делам!')
        return
      }

      // 10) ИИ (Groq): Боря отвечает ВООБЩЕ НА ВСЁ, что ему адресовано (и на любую болтовню своих)
      const addressed = /(боря|боренька|борька|котик|мяу|мурр|кот[еио]?\b)/u.test(msg)
      if (!state.sleeping && (addressed || isKnown)) {
        const now2 = Date.now()
        if (now2 - (lastChatAt.ai || 0) < 2500) return // анти-спам ИИ
        lastChatAt.ai = now2
        groqAnswer(message, username).then((answer) => {
          if (answer) {
            catSay(answer.replace(/\s+/g, ' ').slice(0, 190))
            return
          }
          // ИИ молчит (нет ключа/ошибки) - кот не молчит никогда!
          const canned = [
            'Мяу? *наклоняет голову*',
            'Мурр... Я кот, я задумался. Ещё разок?',
            '*играет с хвостом* Мяу-мяу!',
            'Мяу! Но я почти понял! Повтори ещё разок?'
          ]
          catSay(canned[Math.floor(Math.random() * canned.length)])
        }).catch(() => { /* молча */ })
        return
      }

      // 11) незнакомец просит что-то
      if (!isKnown && /(добудь|дай|принеси|помоги)/u.test(msg)) {
        catSay(`Мурр, я тебя не знаю... Спроси хозяина! *подозрительно щурится*`)
      }
    })
  }

  spawnBot()
}

module.exports = { makeBorya }
