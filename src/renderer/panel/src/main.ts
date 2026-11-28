import { createApp } from 'vue'
import App from './App.vue'
import PomodoroFloat from './components/PomodoroFloat.vue'
import '@renderer/shared/dark-theme.css'

createApp(location.hash === '#pomodoro-float' ? PomodoroFloat : App).mount('#app')
