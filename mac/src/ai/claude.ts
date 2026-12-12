import {query, type SDKResultMessage} from '@anthropic-ai/claude-agent-sdk'
import {validTokens} from './budget.ts'
import {checkExit, NotSignedIn, startCli, withDeadline, type CancellableCall} from './first-answer.ts'
import {CLAUDE_SIGN_IN} from './messages.mjs'
import type {Provider} from './provider.ts'

const SIGNED_OUT = /\bnot logged in\b|\brun \/login\b|\binvalid api key\b/i

const signedOut = (error: unknown) => SIGNED_OUT.test(error instanceof Error ? error.message : String(error))

export const claude = (bin: string) => ({
  name: 'claude',
  run(call: CancellableCall) {
    const {system, prompt, schema, cwd, env} = call
    return withDeadline('claude', call, async (abortController) => {
      let cli: ReturnType<typeof startCli> | undefined
      const messages = query({prompt, options: {
        pathToClaudeCodeExecutable: bin,
        cwd,
        env,
        systemPrompt: system,
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
        tools: [],
        maxTurns: 3,
        persistSession: false,
        outputFormat: {type: 'json_schema', schema},
        abortController,
        spawnClaudeCodeProcess({command, args, cwd, env}) {
          cli = startCli(command, args, cwd, env, abortController.signal)
          return cli.child
        },
      }})
      try {
        let model = ''
        let result: SDKResultMessage | undefined
        let streamError: unknown
        try {
          for await (const m of messages) {
            if (m.type === 'system' && m.subtype === 'init') model = m.model
            if (m.type === 'result') result = m
          }
        } catch (error) {
          streamError = error
        }
        const exit = await cli?.closed
        if (result && result.subtype !== 'success') {
          const detail = Array.isArray(result.errors) && result.errors.join('; ')
          if (detail) throw new Error(detail)
        }
        if (result?.subtype === 'success' && result.is_error && result.result) throw new Error(result.result)
        if (exit) checkExit('claude', exit)
        if (streamError) throw streamError
        if (!result || result.subtype !== 'success' || result.is_error) throw new Error('claude stopped without an answer')
        const {usage, structured_output: data, total_cost_usd: costUsd} = result
        const counts = [usage?.input_tokens, usage?.output_tokens, usage?.cache_creation_input_tokens ?? 0, usage?.cache_read_input_tokens ?? 0]
        if (!counts.every(validTokens)) throw new Error('claude reported invalid token usage')
        const tokens = counts.reduce((sum, count) => sum + count, 0)
        if (!validTokens(tokens)) throw new Error('claude reported invalid token usage')
        return {data, model, tokens, costUsd}
      } catch (error) {
        if (signedOut(error) && !abortController.signal.aborted) throw new NotSignedIn(CLAUDE_SIGN_IN)
        throw error
      } finally {
        messages.close()
      }
    })
  },
} satisfies Provider)
