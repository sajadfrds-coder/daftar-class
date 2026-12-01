declare module 'qrcode' {
  export interface QRCodeColorOptions {
    dark?: string
    light?: string
  }
  export interface QRCodeToDataURLOptions {
    width?: number
    margin?: number
    scale?: number
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H'
    color?: QRCodeColorOptions
  }
  export function toDataURL(text: string, options?: QRCodeToDataURLOptions): Promise<string>
  export function toCanvas(
    canvas: HTMLCanvasElement,
    text: string,
    options?: QRCodeToDataURLOptions
  ): Promise<void>
}
