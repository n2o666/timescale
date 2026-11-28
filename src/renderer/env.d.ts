/// <reference types="vite/client" />

// 通配模块声明必须放在无顶层 import 的文件里，否则整份文件会退化为模块增强而失效
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}
