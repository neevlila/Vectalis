/// <reference types="vite/client" />

declare module 'exceljs/dist/exceljs.min.js' {
  import type * as ExcelJS from 'exceljs';
  export default ExcelJS;
}
