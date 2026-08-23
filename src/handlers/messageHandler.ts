import { WASocket, WAMessage, isJidGroup } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { loadPersona } from '../utils/persona.ts';

const personaText = loadPersona();

export async function handleGroupMessage(
  sock: WASocket,
  msg: WAMessage,
  ai: GoogleGenAI
): Promise<void> {
  if (!msg.message || msg.key.fromMe) return;

  const jid = msg.key.remoteJid;
  if (!jid || !isJidGroup(jid)) return;

  const botJid = sock.user?.id ? sock.user.id.split(':')[0] + '@s.whatsapp.net' : '';

  const text =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    '';

  const contextInfo = msg.message.extendedTextMessage?.contextInfo;
  const mentionedJids = contextInfo?.mentionedJid || [];
  const quotedParticipant = contextInfo?.participant;

  const isMentioned = botJid ? mentionedJids.includes(botJid) : false;
  const isQuoted = botJid ? quotedParticipant === botJid : false;
  const hasNameTag = text.toLowerCase().includes('rubix');

  if (!isMentioned && !isQuoted && !hasNameTag) {
    return;
  }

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
      model: 'gemini-2.5-flash-lite',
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
