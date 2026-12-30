window.__ModuleLoader__.load({
  id: 'dsh-reply-prediction',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const pendingSessions = new Set()

    function requestPrediction(sessionId, signal) {
      const transport = globalThis.__DSH_TRANSPORT__
      const carrier = transport && typeof transport.fetch === 'function' ? transport.fetch : fetch
      const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : undefined
      const url = base ? new URL('api/reply-prediction', base) : 'api/reply-prediction'
      return carrier(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
        signal,
      })
    }

    function showSuggestion(slots, sessionId, text, inputActions, draftRev) {
      let remove
      function dismiss() {
        const dispose = remove
        remove = undefined
        dispose?.()
      }
      function Preview() {
        const ref = React.useRef(null)
        React.useLayoutEffect(() => {
          const editor = ref.current?.closest('[data-input-scroll]')?.querySelector('[data-composer-input]')
          if (!editor) return
          function onKey(event) {
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat ||
                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
                editor.getAttribute('aria-expanded') === 'true') return
            if (event.key === 'Tab') {
              const span = typeof inputActions.captureInsertion === 'function'
                ? inputActions.captureInsertion()
                : { start: 0, end: 0, draftRev }
              if (!inputActions.insertText(text, span)) return
            } else if (event.key !== 'Escape') {
              return
            }
            event.preventDefault()
            event.stopImmediatePropagation()
            dismiss()
          }
          editor.addEventListener('keydown', onKey, true)
          editor.addEventListener('compositionstart', dismiss)
          return () => {
            editor.removeEventListener('keydown', onKey, true)
            editor.removeEventListener('compositionstart', dismiss)
          }
        }, [])
        return h(
          'span',
          {
            ref,
            'data-reply-prediction': '',
            style: { display: 'inline-flex', alignItems: 'center', gap: '8px', maxWidth: '100%' },
          },
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, text),
          h('kbd', {
            style: {
              flex: 'none',
              fontSize: '11px',
              lineHeight: '16px',
              padding: '0 5px',
              borderRadius: '4px',
              border: '1px solid currentColor',
              opacity: 0.65,
              fontFamily: 'inherit',
            },
          }, 'Tab'),
        )
      }
      try {
        remove = slots.register({
          name: 'conversation.input.placeholder',
          select: owner => owner.sessionId === sessionId ? true : null,
        }, Preview)
      } catch (error) {
        console.warn('[reply-prediction] placeholder slot unavailable:', error?.message || error)
      }
      return dismiss
    }

    function PredictionController({ slots, useSession, useInput, inputActions, sessionId }) {
      const running = useSession(s => Boolean(s?.running))
      const ready = useSession(s => Boolean(
        s && s.openState === 'open' && !s.blank && !s.subagent &&
        !s.awaitingFirstTurn && !(s.pendingSubmissions?.length),
      ))
      const phase = useInput(s => s?.phase)
      const empty = useInput(s => Boolean(
        s && !s.draft && !(s.attachmentIds?.length) && !(s.occurrences?.length) && !(s.queue?.length),
      ))
      const draftRev = useInput(s => s?.draftRev ?? 0)

      React.useLayoutEffect(() => {
        if (!sessionId) return
        if (running) {
          pendingSessions.add(sessionId)
          return
        }
        if (!empty) {
          pendingSessions.delete(sessionId)
          return
        }
        if (!pendingSessions.has(sessionId) || !ready || phase !== 'plain') return

        const controller = new AbortController()
        const { signal } = controller
        let dismiss
        const timer = setTimeout(async () => {
          pendingSessions.delete(sessionId)
          try {
            const response = await requestPrediction(sessionId, signal)
            const data = await response.json().catch(() => ({ error: 'HTTP ' + response.status }))
            if (data.error) throw new Error(data.error)
            if (signal.aborted) return
            if (!response.ok) throw new Error('request')
            const suggestion = typeof data.text === 'string' ? data.text.trim() : ''
            if (suggestion) {
              dismiss = showSuggestion(slots, sessionId, suggestion, inputActions, draftRev)
            }
          } catch (error) {
            if (!signal.aborted) {
              console.warn('[reply-prediction]', error?.name || 'Error', responseStage(error?.message))
            }
          }
        }, 350)
        return () => {
          clearTimeout(timer)
          controller.abort()
          dismiss?.()
        }
      }, [sessionId, running, ready, phase, empty, draftRev, inputActions])

      return null
    }

    function responseStage(message) {
      return ({ model: '模型', session: '会话', context: '上下文' })[message] || '连接'
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
          name: 'conversation.input.overlay', id: 'dsh-reply-prediction', order: 48,
        }, props => h(PredictionController, { ...props, slots: ctx.slots })))
      },
    }
  },
})
