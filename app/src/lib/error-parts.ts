export type ErrorPart = {text: string} | {command: string}

export const errorParts = (error: string): ErrorPart[] =>
  error.split(/`([^`\n]+)`/).flatMap<ErrorPart>((text, i) => (i % 2 ? [{command: text}] : text ? [{text}] : []))
