// سرور SMTP ساختگی برای تست: ایمیل اطلاع‌رسانی استاد را می‌گیرد و چاپ می‌کند
import net from 'net'
import { writeFileSync } from 'fs'

const PORT = 1025
let buffer = ''
let inData = false
let dataBuf = ''

const server = net.createServer((socket) => {
  socket.write('220 fake-smtp ready\r\n')
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf-8')
    let idx
    while ((idx = buffer.indexOf('\r\n')) !== -1) {
      const line = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      if (inData) {
        if (line === '.') {
          inData = false
          console.log('\n===== EMAIL RECEIVED =====')
          const subject = dataBuf.match(/^Subject: (.*)$/m)?.[1]
          const to = dataBuf.match(/^To: (.*)$/m)?.[1]
          console.log('TO      :', to)
          console.log('SUBJECT :', subject)
          console.log('BODY len:', dataBuf.length)
          socket.write('250 OK queued\r\n')
          writeFileSync('/tmp/last-email.txt', dataBuf)
        } else {
          dataBuf += line + '\n'
        }
        continue
      }
      const cmd = line.split(' ')[0].toUpperCase()
      if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250-fake-smtp\r\n250 AUTH PLAIN LOGIN\r\n')
      else if (cmd === 'AUTH') socket.write('235 authenticated\r\n')
      else if (cmd === 'MAIL' || cmd === 'RCPT') socket.write('250 OK\r\n')
      else if (cmd === 'DATA') {
        inData = true
        dataBuf = ''
        socket.write('354 go ahead\r\n')
      } else if (cmd === 'QUIT') socket.write('221 bye\r\n')
      else if (cmd === 'NOOP') socket.write('250 OK\r\n')
      else socket.write('250 OK\r\n')
    }
  })
})

let dataBuf = ''
server.listen(PORT, () => console.log(`fake SMTP on :${PORT}`))
