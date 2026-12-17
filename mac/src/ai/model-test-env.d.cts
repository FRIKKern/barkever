export function credentialRefusal(args: string[], env?: NodeJS.ProcessEnv): string | undefined
export function guardPreload(file: string): string
export function isProxyEnv(name: string): boolean
export const modelTestGuardOptions: string
export function scrubModelEnv<T extends string | undefined>(env: Record<string, T>): Record<string, T>
export function storedCredentialRefusal(files: string[]): string | undefined
