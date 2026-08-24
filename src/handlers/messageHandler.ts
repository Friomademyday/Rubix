import { WASocket, WAMessage, isJidGroup, jidNormalizedUser } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { loadPersona } from '../utils/persona.js';

const personaText = loadPersona();

export async function handleGroupMessage(
  sock: WASocket,
  msg: WAMessage,
  ai: GoogleGenAI
): Promise<void> {
  if (!msg.message || msg.key.fromMe) return;

  const jid = msg.key.remoteJid;
  if (!jid) return;

  // Debug log: print every raw message received
  console.log('--- Incoming Message Detected ---');
  console.log('From JID:', jid);
  console.log('Is Group:', isJidGroup(jid));

  // Extract text content from common message types
  const text =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    '';

  console.log('Message Text:', text);

  // Normalize bot JID format
  const rawBotId = sock.user?.id || '';
  const botJid = jidNormalizedUser(rawBotId);
  console.log('Bot JID (Normalized):', botJid);

  const contextInfo = msg.message.extendedTextMessage?.contextInfo;
  
  // Normalize mentioned JIDs to prevent matching failures
  const mentionedJids = (contextInfo?.mentionedJid || []).map((id) => jidNormalizedUser(id));
  const quotedParticipant = contextInfo?.participant ? jidNormalizedUser(contextInfo.participant) : '';

  const isMentioned = botJid ? mentionedJids.includes(botJid) : false;
  const isQuoted = botJid ? quotedParticipant === botJid : false;
  const hasNameTag = text.toLowerCase().includes('rubix');

  console.log(`Check Results -> Mentioned: ${isMentioned}, Quoted: ${isQuoted}, Has Name: ${hasNameTag}`);

  // Skip if not tagged, quoted, or named
  if (!isMentioned && !isQuoted && !hasNameTag) {
    console.log('Result: Message ignored (Not tagged/mentioned).');
    return;
  }

  console.log('Result: Trigger accepted! Processing response...');

  const promptText = text.replace(/@\d+/g, '').replace(/rubix/gi, '').trim();
  const finalPrompt = promptText || 'Hello!';

  let placeholderMsg;
  try {
    placeholderMsg = await sock.sendMessage(
      jid,
      { text: '_rubixing..._' },
      { quoted: msg }
    );
  } catch (err) {
    console.error('Failed to send placeholder message:', err);
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: finalPrompt,
      config: {
        systemInstruction: personaText,
        temperature: 0.7
      }
    });

    const replyText = response.text || 'Process interrupted.';

    if (placeholderMsg && placeholderMsg.key) {
      await sock.sendMessage(jid, {
        text: replyText,
        edit: placeholderMsg.key
      });
    }
  } catch (error) {
    console.error('Error generating content from Gemini:', error);
    if (placeholderMsg && placeholderMsg.key) {
      await sock.sendMessage(jid, {
        text: 'System core error. Try again.',
        edit: placeholderMsg.key
      });
    }
  }
        }
