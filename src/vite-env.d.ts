/// <reference types="vite/client" />

declare global {
  interface Window {
    electronAPI?: {
      openCsv: () => Promise<string | null>
      openVideo: () => Promise<string | null>
      readFile: (filePath: string) => Promise<string>
      toFileUrl: (filePath: string) => Promise<string>
      toMediaUrl: (filePath: string) => Promise<string>
    }
  }
}

export {}
