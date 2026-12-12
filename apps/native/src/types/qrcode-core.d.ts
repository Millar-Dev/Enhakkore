/** The qrcode package's core encoder, imported directly so no canvas or Node code reaches the phone. */
declare module 'qrcode/lib/core/qrcode' {
  export { create } from 'qrcode';
}
