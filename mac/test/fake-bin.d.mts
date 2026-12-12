type FakeCall = {cli: string; pid: number; cwd: string; env: string[]; home: string; codexHome?: string; links?: string[]; args: string[]; system: string; prompt: string}
type Behavior = 'answer' | 'fail' | 'hang' | 'crash' | 'quiet' | 'limit' | 'no-turn' | 'login' | 'logged-out' | {reply: unknown} | {sign: string}
export type FakeBehavior = Partial<Record<'claude' | 'codex', Behavior>>

export const PARENT_WATCH: string
export function fakeCliDigests(): string
export function installFakeBin(dir: string, behavior: FakeBehavior): {
  behave(next: FakeBehavior): void
  calls(): FakeCall[]
  termed(): Record<number, number>
  trapped(): Record<string, number>
}
