// Baileys WhatsApp Bot - 2025 Updated (Pairing Code Method)
// No QR terminal needed!

const { default: makeWASocket, DisconnectReason, useMultiFileAuthState, downloadMediaMessage, makeCacheableSignalKeyStore } = require('@whiskeysockets/baileys')
const axios = require('axios')
const express = require('express')
const pino = require('pino')

// Configuration
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/whatsapp-webhook'
const PORT = process.env.PORT || 3000
const PHONE_NUMBER = process.env.PHONE_NUMBER // Your phone number (e.g., "6281234567890")

// Express server
const app = express()
app.use(express.json())

let sock // WhatsApp socket
let pairingCode = null

// Initialize WhatsApp connection with Pairing Code
async function connectToWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys')
    
    sock = makeWASocket({
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' }))
        },
        logger: pino({ level: 'silent' }),
        browser: ['Satori Bot', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: true,
        // Don't print QR in terminal
        printQRInTerminal: false
    })

    // Save credentials
    sock.ev.on('creds.update', saveCreds)

    // Connection updates
    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update
        
        // Request pairing code when connecting
        if (connection === 'open') {
            console.log('âœ… Satori Bot connected to WhatsApp!')
            pairingCode = null
        } else if (qr) {
            // If you still want QR as backup, you can handle it here
            console.log('QR Code available, but using pairing code instead')
        } else if (connection === 'close') {
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut
            console.log('Connection closed. Reconnecting:', shouldReconnect)
            
            if (shouldReconnect) {
                setTimeout(connectToWhatsApp, 3000)
            }
        }
        
        // Request pairing code if not connected
        if (!state.creds.registered && PHONE_NUMBER) {
            console.log('Requesting pairing code for:', PHONE_NUMBER)
            try {
                pairingCode = await sock.requestPairingCode(PHONE_NUMBER)
                console.log('í´‘ Your Pairing Code:', pairingCode)
                console.log('Open WhatsApp > Linked Devices > Link a Device > Link with phone number')
                console.log('Enter this code:', pairingCode)
            } catch (err) {
                console.error('Error requesting pairing code:', err)
            }
        }
    })

    // Handle incoming messages
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return
        
        for (const msg of messages) {
            await handleMessage(msg)
        }
    })
}

// Handle individual message
async function handleMessage(msg) {
    try {
        if (!msg.message) return
        if (msg.key.fromMe) return // Ignore own messages
        
        const isGroup = msg.key.remoteJid.includes('@g.us')
        const sender = msg.key.remoteJid
        
        // Extract message text
        let text = ''
        if (msg.message.conversation) {
            text = msg.message.conversation
        } else if (msg.message.extendedTextMessage) {
            text = msg.message.extendedTextMessage.text
        } else if (msg.message.imageMessage) {
            text = msg.message.imageMessage.caption || ''
        } else if (msg.message.documentMessage) {
            text = msg.message.documentMessage.caption || ''
        }
        
        // Check if bot should respond
        const shouldRespond = !isGroup || 
                             text.toLowerCase().includes('!satori') || 
                             text.toLowerCase().includes('@satori')
        
        if (!shouldRespond) return
        
        // Check for media
        const hasMedia = !!(msg.message.imageMessage || 
                           msg.message.documentMessage || 
                           msg.message.videoMessage)
        
        let mediaData = null
        if (hasMedia) {
            try {
                const buffer = await downloadMediaMessage(msg, 'buffer', {})
                mediaData = {
                    buffer: buffer.toString('base64'),
                    mimetype: msg.message.imageMessage?.mimetype || 
                             msg.message.documentMessage?.mimetype || 
                             'application/octet-stream'
                }
            } catch (err) {
                console.error('Error downloading media:', err)
            }
        }
        
        // Get group name
        let groupName = 'Private Chat'
        if (isGroup) {
            try {
                const groupMetadata = await sock.groupMetadata(sender)
                groupName = groupMetadata.subject || sender.split('@')[0]
            } catch {
                groupName = sender.split('@')[0]
            }
        }
        
        // Send to n8n webhook
        const payload = {
            from: sender,
            body: text,
            isGroup: isGroup,
            groupName: groupName,
            hasMedia: hasMedia,
            media: mediaData,
            timestamp: new Date().toISOString(),
            messageId: msg.key.id
        }
        
        console.log(`í³¨ Message from ${groupName}: "${text.substring(0, 50)}..."`)
        
        await axios.post(N8N_WEBHOOK_URL, payload, {
            timeout: 30000
        }).catch(err => {
            console.error('Error sending to n8n:', err.message)
        })
        
    } catch (error) {
        console.error('Error handling message:', error)
    }
}

// Express endpoints
app.post('/send-message', async (req, res) => {
    try {
        const { to, message } = req.body
        
        if (!to || !message) {
            return res.status(400).json({ error: 'Missing to or message' })
        }
        
        await sock.sendMessage(to, { text: message })
        console.log(`âœ‰ï¸ Sent to ${to}`)
        res.json({ success: true })
        
    } catch (error) {
        console.error('Error sending:', error)
        res.status(500).json({ error: error.message })
    }
})

// Get pairing code endpoint
app.get('/pairing-code', (req, res) => {
    if (pairingCode) {
        res.json({ code: pairingCode })
    } else {
        res.json({ code: null, message: 'Already connected or waiting for connection' })
    }
})

// Health check
app.get('/health', (req, res) => {
    res.json({ 
        status: 'online', 
        bot: 'Satori Komeiji',
        connected: !!sock?.user,
        pairingCode: pairingCode
    })
})

// Start server
app.listen(PORT, () => {
    console.log(`íº€ Satori Bot running on port ${PORT}`)
    console.log(`í³± Visit https://your-app.koyeb.app/health to check status`)
    console.log(`í´‘ Visit https://your-app.koyeb.app/pairing-code to get your code`)
})

// Connect to WhatsApp
connectToWhatsApp()

// Graceful shutdown
process.on('SIGINT', async () => {
    console.log('\ní±‹ Shutting down...')
    if (sock) {
        await sock.logout()
    }
    process.exit(0)
})
