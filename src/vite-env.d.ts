/// <reference types="vite/client" />

declare global {
  interface Window {
    electronAPI?: {
      openCsv: () => Promise<string | null>
      openVideo: () => Promise<string | null>
      readFile: (filePath: string) => Promise<string>
      toFileUrl: (filePath: string) => Promise<string>
      toMediaUrl: (filePath: string) => Promise<string>
      runStumpyAnalysis: (payload: {
        series?: number[]
        left?: number[]
        right?: number[]
        windowSize?: number
        topK?: number
      }) => Promise<{
        ok: boolean
        windowSize?: number
        profile?: Array<number | null>
        motifIndex?: number | null
        motifDistance?: number | null
        topMotifs?: Array<{
          rank: number
          leftIndex: number
          rightIndex: number | null
          distance: number
          threshold?: number
          occurrenceCount?: number
          leftOccurrenceCount?: number
          rightOccurrenceCount?: number
          leftOccurrences?: number[]
          rightOccurrences?: number[]
        }>
        error?: string
      }>
      cloudSavePhaseMotifs: (opts: {
        phaseLabel: "pas" | "trot" | "galop"
        motifs: Array<{
          rank: number
          distance: number
          threshold: number
          occurrenceCount: number
          motifVector: number[]
          metadata?: Record<string, unknown>
        }>
        params: {
          axis: "x" | "y" | "z" | "a"
          fmin: number
          fmax: number
          windowSize: number
        }
        sourceSample?: string | null
      }) => Promise<{ success: boolean; count?: number; error?: string }>
      cloudListPhaseMotifs: (opts?: {
        phaseLabel?: "pas" | "trot" | "galop"
        axis?: "x" | "y" | "z" | "a"
      }) => Promise<{
        success: boolean
        motifs?: Array<{
          id: string
          phase_label: "pas" | "trot" | "galop"
          motif_vector: number[]
          window_size: number
          axis: "x" | "y" | "z" | "a"
          fmin?: number
          fmax?: number
          match_threshold?: number
          occurrence_count?: number
        }>
        error?: string
      }>
      cloudDeletePhaseMotif: (opts: {
        motifId: string
      }) => Promise<{
        success: boolean
        error?: string
      }>
      cloudDeleteAllPhaseMotifs: () => Promise<{
        success: boolean
        count?: number
        error?: string
      }>
    }
  }
}

export {}
