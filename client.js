window.__ModuleLoader__.load({
  id: 'dsh-ghost-text',
  factory(require) {
    const { createElement: h, useRef, useEffect, useState, useSyncExternalStore } = require('react')
    const key = 'stapler2005:ghost:v1'
    const meter = key + ':meter'
    const language = key + ':style'
    const defaults = { mode: 'off', wait: 600, limit: 50, learn: false }
    const waits = [400, 600, 1000, 1500].map(ms => [ms, ms / 1000 + ' 秒'])
    waits.push(['custom', '自定义'])
    const validWait = ms => Number.isInteger(ms) && ms >= 1 && ms <= 60000
    const limits = [10, 25, 50, 100, 200, 500].map(n => [n, n + ' 次'])
    limits.push(['custom', '自定义'], ['unlimited', '不设上限'])
    const validCount = n => Number.isSafeInteger(n) && n > 0
    const dailyLimit = opt => opt.limit === 'custom' ? opt.customLimit : opt.limit
    const labels = {
      idle: '等待对话', off: '已暂停', loading: '正在预测…', ok: '已收到建议', cached: '已复用建议',
      private: '疑似敏感内容，已跳过', 'no-off': '模型未声明关闭思考的选项', 'no-model': '请先在 DSH 选择模型',
      timeout: '响应超时', session: '会话未就绪', denied: '仅限当前 DSH 所有者使用', empty: '这次没有合适的建议',
      provider: '调用失败，请检查当前模型', unexpected: '模型返回了非预期内容', stale: '内容已变更',
      busy: '其他预测进行中', limit: '已到今日上限', offline: '预测服务未连接', invalid: '请求格式不匹配',
      accepted: '已采纳', dismissed: '已收起', restricted: '当前输入不适合补全', compose: '输入法选字中',
    }
    const load = (id, fallback) => {
      try { return JSON.parse(localStorage.getItem(id)) ?? fallback } catch { return fallback }
    }
    function save(id, data) {
      try { localStorage.setItem(id, JSON.stringify(data)); return true } catch { return false }
    }
    function config() {
      const c = load(key, {})
      return {
        mode: ['next', 'both'].includes(c.mode) ? c.mode : 'off',
        wait: waits.some(([id]) => id === c.wait) ? c.wait : defaults.wait,
        customWait: validWait(c.customWait) ? c.customWait : defaults.wait,
        limit: limits.some(([id]) => id === c.limit) ? c.limit : defaults.limit,
        customLimit: validCount(c.customLimit) ? c.customLimit : defaults.limit,
        stream: c.stream === true,
        learn: c.learn === true,
      }
    }
    let prefs = config(), status = prefs.mode === 'off' ? 'off' : 'idle'
    const subscribers = new Set()
    const listen = callback => { subscribers.add(callback); return () => subscribers.delete(callback) }
    const notify = () => subscribers.forEach(fn => fn())
    const report = code => { status = code; notify() }
    const update = (field, value) => {
      prefs = { ...prefs, [field]: value }
      save(key, prefs)
      if (!prefs.learn) save(language, {})
      report(prefs.mode === 'off' ? 'off' : 'idle')
    }
    const day = () => new Date().toDateString()
    function used() {
      const m = load(meter, {})
      return m.day === day() && Number.isSafeInteger(m.n) && m.n >= 0 ? m.n : 0
    }
    function reserve() {
      const limit = dailyLimit(prefs), n = used()
      if (limit !== 'unlimited' && n >= limit) return false
      return save(meter, { day: day(), n: n + 1 })
    }
    // Store only counts for a small fixed vocabulary, never a user's draft.
    const starts = ['简单说说看', '详细讲讲', '你帮我', '帮我', '你觉得', '能不能', '可以', '这个不错', '为什么', '请', '麻烦', '再', '我想', '怎么', '谢谢']
    function remember(text) {
      if (!prefs.learn) return
      const match = starts.find(p => text.trim().startsWith(p))
      if (!match) return
      const counts = load(language, {})
      counts[match] = Math.min((Number(counts[match]) || 0) + 1, 10000)
      save(language, counts)
    }
    function rank(items, prefix) {
      if (!prefs.learn || prefix) return items
      const counts = load(language, {})
      const score = s => Number(counts[starts.find(p => s.startsWith(p))]) || 0
      return [...items].sort((x, y) => score(y) - score(x))
    }
    function blocked(s) {
      return /\b(?:sk|rk|pk|ghp|github_pat|glpat|xox[baprs])[-_][\w-]{8,}|\bBearer\s+\S+|-----BEGIN [^-]*PRIVATE KEY|(?:api[-_ ]?key|passw(?:or)?d|密钥|密码|access[-_ ]?token|authorization|secret)\s*["']?\s*[:=：]\s*\S|\beyJ[\w-]{8,}\.[\w-]{5,}\.[\w-]+|\b[A-Fa-f\d]{40,}\b/i.test(s)
    }
    const allowed = draft => draft.length <= 600 && draft.trim().length >= 2 &&
      !/^\s*[/!@#]/.test(draft) && !/(?:^|\s)[/@]\S*$/.test(draft) && !blocked(draft)
    // Paint the keycap in the last fragment of the suggestion, outside Lexical's draft.
    const tabCap = encodeURIComponent([
      '<svg xmlns="http://www.w3.org/2000/svg" width="31" height="18" viewBox="0 0 31 18">',
      '<style>rect{fill:#edeef0;stroke:#d0d3d8}text{fill:#626871}@media(prefers-color-scheme:dark){rect{fill:#414347;stroke:#595c62}text{fill:#d1d4d9}}</style>',
      '<rect x=".5" y=".5" width="30" height="17" rx="4"/>',
      '<text x="15.5" y="12.5" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11" font-weight="500">Tab</text></svg>',
    ].join(''))
    const css = [
      `[data-dsg-tail] p:last-child::after,[data-dsg-tail]:not(:has(p))::after,[data-dsg-empty]::before{content:var(--dsg-text)!important;color:var(--dsw-alias-label-caption,#888);pointer-events:none;user-select:none;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;letter-spacing:inherit;padding-right:37px;background:url("data:image/svg+xml,${tabCap}") right center / 31px 18px no-repeat;box-decoration-break:slice}`,
      '[data-dsg-empty]::before{position:absolute;inset:4px 8px auto 14px;box-sizing:border-box;width:fit-content;max-width:calc(100% - 22px);text-align:start;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
      '[data-dsg-empty]+[data-composer-placeholder]{visibility:hidden!important}',
      '[data-dsg-tail] p:last-child>br:only-child{display:none}',
      '[data-dsg-btn]{box-sizing:border-box;position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;border:0;border-radius:6px;cursor:pointer;background:transparent;color:var(--dsw-alias-label-tertiary,#888);padding:4px}',
      '[data-dsg-btn]:hover,[data-dsg-btn][aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover,#8882)}',
      '[data-dsg-btn][data-on=true]{color:var(--dsw-alias-state-business-primary,#0c937a)}',
      '[data-dsg-btn][data-ready=true]::after{content:"";position:absolute;right:1px;top:1px;width:6px;height:6px;border-radius:50%;background:currentColor}',
      '.dsg-panel{font-family:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,CanvasText);background:var(--dsw-alias-bg-primary,Canvas);border:1px solid var(--dsw-alias-border-primary,#8885);border-radius:8px;padding:16px;box-shadow:0 8px 30px #0002;box-sizing:border-box;max-width:calc(100vw - 16px);width:320px;max-height:calc(100vh - 20px);overflow:auto}',
      '.dsg-panel[popover]{position:fixed;inset:auto;margin:0}',
      '.dsg-panel h3{font:inherit;font-size:15px;font-weight:600;margin:0}',
      '.dsg-panel p{margin:8px 0 12px;color:var(--dsw-alias-label-secondary,inherit);font-size:12px}',
      '.dsg-panel label,.dsg-line{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-block:7px}',
      '.dsg-panel label select{font:inherit;color:inherit;background:transparent;border:1px solid #8885;border-radius:5px;padding:4px 6px;max-width:64%}',
      '.dsg-panel option{color:CanvasText;background:Canvas}',
      '.dsg-panel input[type=checkbox]{accent-color:var(--dsw-alias-state-business-primary,#168c7b);width:16px;height:16px}',
      '.dsg-panel input[role=switch]{appearance:none;display:flex;align-items:center;box-sizing:border-box;width:32px;height:18px;padding:2px;margin:2px;cursor:pointer;border:0;border-radius:10px;background:#80858d99}',
      '.dsg-panel input[role=switch]::before{content:"";display:block;width:14px;height:14px;background:white;border-radius:50%;box-shadow:0 1px 2px #0003}',
      '.dsg-panel input[role=switch]:checked{background:var(--dsw-alias-state-business-primary,#168c7b)}',
      '.dsg-panel input[role=switch]:checked::before{transform:translateX(14px)}',
      '.dsg-panel input[role=switch]:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
      '.dsg-panel .dsg-number{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border:1px solid #8885;border-radius:5px;max-width:60%;box-sizing:border-box}',
      '.dsg-panel .dsg-number:focus-within{border-color:var(--dsw-alias-state-business-primary,#168c7b)}',
      '.dsg-panel .dsg-number input{font:inherit;font-variant-numeric:tabular-nums;color:inherit;text-align:right;width:7ch;min-width:0;background:transparent;border:0;outline:0;padding:0}',
      '.dsg-panel .dsg-number:has([aria-invalid=true]){border-color:var(--dsw-alias-state-danger-primary,#d95959)}',
      '.dsg-panel .dsg-number input[inputmode=numeric]{width:16ch}',
      '.dsg-panel small{font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}',
      '.dsg-panel .dsg-info{border-top:1px solid #8884;margin-top:6px;padding-top:10px}',
    ].join('\n')
    function CustomNumber({ field, stored }) {
      const [draft, setDraft] = useState(null)
      const time = field === 'customWait'
      const label = time ? '自定义时长' : '自定义次数'
      const unit = time ? '秒' : '次'
      const hint = time ? '0.001 至 60 秒，最多 3 位小数' : '大于 0 的整数'
      const text = draft ?? String(time ? stored / 1000 : stored)
      const value = time ? Math.round(Number(text) * 1000) : Number(text)
      const valid = time ? /^\d*(?:\.\d{0,3})?$/.test(text) && validWait(value) : /^\d+$/.test(text) && validCount(value)
      function commit() {
        if (valid && value !== stored) update(field, value)
        setDraft(null)
      }
      function keydown(e) {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') {
          e.preventDefault()
          if (valid) e.currentTarget.blur()
        } else if (e.key === 'Escape' && draft !== null) {
          e.preventDefault()
          e.stopPropagation()
          setDraft(null)
        }
      }
      return h('div', null,
        h('label', null, label,
          h('span', { className: 'dsg-number' },
            h('input', {
              type: 'text', inputMode: time ? 'decimal' : 'numeric', value: text, 'aria-label': label + '（' + unit + '）',
              'aria-invalid': !valid, title: hint,
              onChange: e => {
                const normalized = e.target.value.normalize('NFKC').trim()
                setDraft(time ? normalized.replace(/[,。]/g, '.') : normalized)
              },
              onBlur: commit, onKeyDown: keydown,
            }), unit)),
        !valid && h('small', { role: 'alert' }, '请输入' + hint + '。'))
    }
    function Options() {
      const opt = useSyncExternalStore(listen, () => prefs)
      const code = useSyncExternalStore(listen, () => status)
      const n = useSyncExternalStore(listen, used)
      const limit = dailyLimit(opt)
      const choice = (field, label, pairs) => h('label', { key: field }, label,
        h('select', { value: opt[field], onChange: e => update(field, pairs[e.target.selectedIndex][0]) },
          ...pairs.map(([id, title]) => h('option', { key: id, value: id }, title))))
      return h('div', null,
        h('h3', null, '幽灵补全 · Ghost Text'),
        h('p', null, '使用 DSH 的会话模型，预测会产生额外用量。最近 4 条对话文本会发给模型；开启续写还会发送未提交的草稿。'),
        choice('mode', '预测范围', [['off', '暂停'], ['next', '仅下一句'], ['both', '下一句 + 草稿续写']]),
        choice('wait', '输入停顿', waits),
        opt.wait === 'custom' && h(CustomNumber, { field: 'customWait', stored: opt.customWait }),
        h('label', { title: '边生成边显示，按 Tab 采纳当前可见文字' }, '流式预测',
          h('input', { type: 'checkbox', role: 'switch', checked: opt.stream, onChange: e => update('stream', e.target.checked) })),
        choice('limit', '每日上限', limits),
        opt.limit === 'custom' && h(CustomNumber, { field: 'customLimit', stored: opt.customLimit }),
        opt.limit === 'unlimited' && h('small', null, '预测仍会消耗模型额度。'),
        h('label', null, '按常用开头排序', h('input', { type: 'checkbox', checked: opt.learn, onChange: e => update('learn', e.target.checked) })),
        opt.learn && h('small', null, '本地只统计预设开头的次数，关闭即清除。'),
        h('div', { className: 'dsg-line dsg-info' },
          h('small', { 'aria-live': 'polite' }, labels[code] || labels.offline),
          h('small', { style: { flexShrink: 0 } }, limit === 'unlimited' ? '今日已用 ' + n + ' 次' : '今日 ' + n + ' / ' + limit)))
    }
    function Settings() {
      return h('div', { className: 'dsg-panel', style: { width: 'min(100%, 460px)', boxShadow: 'none' } }, h(Options))
    }
    function paint(editor, text, empty) {
      if (!editor) return
      editor.removeAttribute('data-dsg-empty')
      editor.removeAttribute('data-dsg-tail')
      editor.style.removeProperty('--dsg-text')
      if (text && !/[\u0000-\u001f]/.test(text)) {
        editor.style.setProperty('--dsg-text', JSON.stringify(text))
        editor.setAttribute(empty ? 'data-dsg-empty' : 'data-dsg-tail', '')
      }
    }
    function atEnd(ed, actions, input) {
      if (!ed || ed.getAttribute('contenteditable') !== 'true' || ed.matches('[aria-disabled=true],[aria-expanded=true],[data-composer-composing],[data-composer-chip-selected]')) return false
      if (document.activeElement !== ed || document.hidden || ed.getAttribute('aria-activedescendant')) return false
      if (!input || input.phase !== 'plain' || input.claim || input.occurrences?.length || input.attachmentIds?.length || !actions?.captureInsertion) return false
      const selection = ed.ownerDocument.getSelection()
      if (!selection?.isCollapsed || !ed.contains(selection.anchorNode)) return false
      if (input.draft && ed.textContent !== input.draft && ed.innerText.replace(/\n\n/g, '\n') !== input.draft) return false
      const span = actions.captureInsertion()
      if (span.start !== input.draft.length || span.end !== span.start || (input.draftRev !== undefined && span.draftRev !== input.draftRev)) return false
      if (input.draft) {
        const after = selection.getRangeAt(0).cloneRange()
        after.setEnd(ed, ed.childNodes.length)
        if (after.toString()) return false
      }
      return true
    }
    async function readPrediction(response, show) {
      // Cached results, errors and hosts without incremental output use ordinary JSON.
      if (!response.headers.get('content-type')?.startsWith('application/x-ndjson')) return response.json()
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) throw new Error('Incomplete prediction')
          const lines = (pending + value).split('\n')
          pending = lines.pop()
          for (const line of lines) {
            if (!line.trim()) continue
            const data = JSON.parse(line)
            if (typeof data.preview === 'string') show(data.preview)
            else if (Array.isArray(data.items) && typeof data.reason === 'string') return data
            else throw new Error('Invalid prediction')
          }
          if (pending.length > 4096) throw new Error('Oversized prediction')
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
    }
    function useEngine(button, props, input, running, route, opt, ready) {
      const latest = useRef(null)
      const machine = useRef(null)
      latest.current = { props, input, running, opt }
      useEffect(() => {
        ready(false)
        const card = button.current?.closest('[data-composer-card]')
        if (!card || !props.sessionId) return
        const editor = () => card.querySelector('[data-composer-input][contenteditable=true]')
        let timer, request, node, composed = false, closed = false, last = '', priorRun = running
        let options = opt, matches = [], index = 0, suppress = null, pendingNext = false
        let cursorOK = false, seenFocus = false, hasGhost = false, partial = false
        const valid = () => !closed && !composed && !latest.current.running && !latest.current.input?.queue?.length &&
          latest.current.opt.mode !== 'off' && atEnd(editor(), latest.current.props.inputActions, latest.current.input)
        function hide() {
          // Never reuse an unfinished preview after an edit, blur or interrupted request.
          if (partial) { matches = []; index = 0; partial = false }
          paint(node, '', false)
          node = null
          if (hasGhost && !closed) ready(false)
          hasGhost = false
        }
        function clear() {
          clearTimeout(timer)
          request?.abort()
          request = undefined
          hide()
          if (status === 'loading' && !closed) report('idle')
        }
        function reset() { clear(); matches = []; index = 0 }
        function render() {
          const d = latest.current.input.draft
          if (!matches[index]?.startsWith(d) || !valid()) return false
          if (d && (!allowed(d) && d.trim().length > 1 || blocked(d) || /^\s*[/@!#]/.test(d))) return false
          const tail = matches[index].slice(d.length)
          if (!tail) return false
          node = editor()
          paint(node, tail, !d)
          hasGhost = true
          ready(true)
          return true
        }
        async function ask(draft) {
          if (!valid() || latest.current.input.draft !== draft || suppress === draft) return
          if (draft && (prefs.mode !== 'both' || !allowed(draft))) return
          if (!reserve()) { report('limit'); return }
          const mine = new AbortController()
          request = mine
          report('loading')
          const date = day(), configAtStart = prefs
          const timeout = setTimeout(() => mine.abort(), 10500)
          try {
            const r = await fetch('/dsh-ghost-text/v1/complete', {
              method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: mine.signal,
              headers: { 'content-type': 'application/json', 'x-ghost-text': '1' },
              body: JSON.stringify({ sessionId: props.sessionId, draft, mode: draft ? 'draft' : 'next', limit: dailyLimit(configAtStart), stream: configAtStart.stream }),
            })
            const current = () => request === mine && !mine.signal.aborted && prefs === configAtStart &&
              valid() && latest.current.input.draft === draft
            const safe = s => typeof s === 'string' && s.trim() && !/[\r\n]/.test(s) && !blocked(draft + s)
            const data = await readPrediction(r, text => {
              if (!r.ok || !configAtStart.stream || !current()) return
              if (!safe(text)) { hide(); return }
              partial = true
              matches = [draft + text]
              index = 0
              render()
            })
            if (data.charged === false && day() === date) save(meter, { day: day(), n: Math.max(0, used() - 1) })
            if (!current()) return
            report(data.reason)
            const items = r.ok && Array.isArray(data.items) ? data.items.filter(safe) : []
            if (!items.length) { hide(); return }
            partial = false
            matches = rank(items, draft).map(s => draft + s)
            index = 0
            render()
          } catch {
            if (request === mine && !closed) {
              hide()
              report(mine.signal.aborted ? 'timeout' : 'offline')
            }
          } finally {
            clearTimeout(timeout)
            if (request === mine) request = undefined
          }
        }
        function refresh(force = false) {
          if (closed) return
          const { input: snap, running: busy, opt: cfg } = latest.current
          const d = snap?.draft ?? ''
          const changed = d !== last
          const changedConfig = options !== cfg
          const finished = priorRun && !busy
          const now = valid()
          if (!force && !changed && !changedConfig && priorRun === busy && now === cursorOK) return
          if (busy || changedConfig) reset()
          if (busy || cfg.mode === 'off') { pendingNext = false; suppress = null }
          if (changed) {
            suppress = null
            pendingNext = false
            if (!d || !matches[index]?.startsWith(d)) { matches = []; index = 0 }
          }
          if (!busy && !d && cfg.mode !== 'off') {
            if (finished || options.mode === 'off') { pendingNext = true; suppress = null }
            else if (changedConfig && suppress !== d) {
              // The settings panel owns focus. Keep one retry pending until the editor is ready.
              const before = dailyLimit(options), after = dailyLimit(cfg)
              if (before !== 'unlimited' && (after === 'unlimited' || after > before)) pendingNext = true
            }
          }
          options = cfg
          priorRun = busy
          cursorOK = now
          last = d
          clear()
          if (!now || suppress === d) return
          if (matches.length && render()) return
          matches = []
          if (!d && pendingNext) {
            // Leave the suggestion pending while focus is outside this editor.
            timer = setTimeout(() => { if (valid()) { pendingNext = false; void ask('') } }, 200)
          } else if (d && cfg.mode === 'both' && allowed(d)) {
            const delay = cfg.wait === 'custom' ? cfg.customWait : cfg.wait
            timer = setTimeout(() => void ask(d), delay)
          } else if (d && blocked(d)) report('private')
        }
        function keydown(ev) {
          const ed = editor()
          if (!ed?.contains(ev.target) || composed || ev.isComposing || ev.keyCode === 229 || ev.defaultPrevented || ev.repeat) return
          const { input: snap, props: p } = latest.current
          const d = snap?.draft ?? ''
          if (ev.key === 'Enter' && !ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
            if (prefs.mode !== 'off' && snap?.phase === 'plain') remember(d)
            reset(); suppress = d; return
          }
          if (!valid() || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
          const take = () => { ev.preventDefault(); ev.stopImmediatePropagation() }
          if (ev.key === 'Escape' && !ev.altKey && (hasGhost || request)) {
            take(); reset(); suppress = d; report('dismissed'); return
          }
          if (!hasGhost || !matches[index]?.startsWith(d) || !ed.hasAttribute(d ? 'data-dsg-tail' : 'data-dsg-empty')) return
          if (ev.altKey && ['ArrowDown', 'ArrowUp'].includes(ev.key) && matches.length > 1) {
            const other = (index + 1) % matches.length
            if (!matches[other].startsWith(d) || matches[other] === d) return
            take(); index = other; render(); return
          }
          if (ev.key !== 'Tab' || ev.altKey) return
          const text = matches[index].slice(d.length)
          const span = p.inputActions.captureInsertion()
          if (!text || span.start !== d.length || span.end !== d.length) return
          if (!p.inputActions.insertText(text, span)) return
          take()
          suppress = d + text
          last = suppress
          reset(); report('accepted')
        }
        function onCompose() { composed = true; cursorOK = false; clear() }
        function doneCompose() { composed = false; schedule(true) }
        let frame
        function schedule(force) {
          cancelAnimationFrame(frame)
          frame = requestAnimationFrame(() => refresh(force === true))
        }
        function onFocus(e) {
          if (!editor()?.contains(e.target)) return
          if (!seenFocus && !latest.current.input?.draft && !latest.current.running && prefs.mode !== 'off') pendingNext = true
          seenFocus = true
          schedule(true)
        }
        function blur() { cursorOK = false; clear() }
        function visibility() { if (document.hidden) blur(); else schedule(true) }
        function onEdit() { if (!composed) { clear(); schedule(true) } }
        const listeners = [[card, 'keydown', keydown], [card, 'compositionstart', onCompose], [card, 'compositionend', doneCompose],
          [card, 'input', onEdit], [card, 'focusin', onFocus], [card, 'focusout', blur],
          [document, 'selectionchange', schedule], [document, 'visibilitychange', visibility]]
        for (const [el, type, fn] of listeners) el.addEventListener(type, fn, true)
        machine.current = refresh
        if (editor() === document.activeElement) onFocus({ target: editor() })
        else schedule(true)
        return () => {
          closed = true; machine.current = null; reset(); cancelAnimationFrame(frame)
          for (const [el, type, fn] of listeners) el.removeEventListener(type, fn, true)
        }
      }, [props.sessionId, route])
      useEffect(() => { machine.current?.() }, [input, running, opt])
    }
    function Ghost(props) {
      const prefsNow = useSyncExternalStore(listen, () => prefs)
      const state = useSyncExternalStore(listen, () => status)
      const input = props.useInput(s => s)
      const running = props.useSessionStatus(s => s?.get(props.sessionId)?.running === true)
      const button = useRef(null), popup = useRef(null)
      const [open, setOpen] = useState(false), [shown, ready] = useState(false)
      const route = props.useProjection('modelSelection', s => JSON.stringify([s?.next?.provider, s?.next?.model]))
      useEngine(button, props, input, running, route, prefsNow, ready)
      useEffect(() => {
        const panel = popup.current
        function place() {
          if (!panel.matches(':popover-open')) return
          const rect = button.current.getBoundingClientRect()
          panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, rect.right - panel.offsetWidth)) + 'px'
          const top = rect.top - panel.offsetHeight - 9
          panel.style.top = Math.max(8, top >= 8 ? top : Math.min(rect.bottom + 8, innerHeight - panel.offsetHeight - 8)) + 'px'
        }
        const onToggle = e => { setOpen(e.newState === 'open'); place() }
        panel.addEventListener('toggle', onToggle)
        const resize = new ResizeObserver(place)
        resize.observe(panel)
        window.addEventListener('resize', place)
        return () => { resize.disconnect(); panel.removeEventListener('toggle', onToggle); window.removeEventListener('resize', place) }
      }, [])
      const tip = '幽灵补全 · ' + (prefsNow.mode === 'off' ? '点击开启' : shown ? 'Tab 采纳 · Alt + ↓ 换一条 · Esc 收起' : labels[state] || '设置')
      return h('span', { style: { display: 'inline-flex' }, 'data-composer-overlay': true },
        h('button', { type: 'button', 'data-dsg-btn': '', 'data-on': prefsNow.mode !== 'off', 'data-ready': shown,
          title: tip, 'aria-label': '幽灵补全设置', 'aria-haspopup': 'dialog', 'aria-expanded': open, ref: button,
          onClick: e => { e.stopPropagation(); popup.current.togglePopover() } },
          h('svg', { 'aria-hidden': true, width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
            strokeLinejoin: 'round', strokeLinecap: 'round', viewBox: '0 0 24 24' },
            h('path', { d: 'M15 10v1' }),
            h('path', { d: 'M7.528 20.472a1.6 1.6 0 0 1 2.277 0l1.057 1.056a1.6 1.6 0 0 0 2.276 0l1.057-1.056a1.6 1.6 0 0 1 2.277 0l1.114 1.114a1.4 1.4 0 0 0 2.414-1V10a8 8 0 0 0-16 0v10.586a1.4 1.4 0 0 0 2.414 1z' }),
            h('path', { d: 'M9 10v1' }))),
        h('div', { ref: popup, className: 'dsg-panel', popover: 'auto', role: 'dialog', 'aria-label': '幽灵补全',
          onMouseDown: e => e.stopPropagation(), onClick: e => e.stopPropagation(), onKeyDown: e => e.stopPropagation() }, h(Options)))
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = css
          document.head.append(style)
          const sync = e => {
            if (e.key === key || e.key === null) prefs = config()
            if ([key, meter, null].includes(e.key)) notify()
          }
          window.addEventListener('storage', sync)
          return () => { style.remove(); window.removeEventListener('storage', sync) }
        })
        const register = (name, Component, order) => ctx.slots.inject(name, () => ctx.slots.register({
          name, id: 'dsh-ghost-text', label: () => '幽灵补全', order,
        }, props => h(Component, props)))
        register('conversation.input.right', Ghost, 20)
        register('settings.section', Settings, 52)
      },
    }
  },
})
