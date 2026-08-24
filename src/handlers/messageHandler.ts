import { WASocket, WAMessage, isJidGroup, jidNormalizedUser, downloadMediaMessage } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { loadPersona } from '../utils/persona.js';
import { getGroupState, setAntiLinkState } from '../config/groupState.js';
import {
  updateGroupSubject,
  updateGroupDescription,
  updateGroupPfp,
  deleteMessage
} from '../services/groupAdminService.js';

const personaText = loadPersona();
const WHATSAPP_LINK_REGEX = /(chat\.whatsapp\.com\/[A-Za-z0-9]{20,26}|whatsapp\.com\/channel\/[A-Za-z0-9]{20,26})/i;

export async function handleGroupMessage(
  sock: WASocket,
  msg: WAMessage,
  ai: GoogleGenAI
): Promise<void> {
  if (!msg.message || msg.key.fromMe) return;

  const jid = msg.key.remoteJid;
  if (!jid) return;

  const isGroup = isJidGroup(jid);

  console.log('--- Incoming Message Detected ---');
  console.log('From JID:', jid);
  console.log('Is Group:', isGroup);

  const text =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    '';

  console.log('Message Text:', text);

  // --- ANTI-LINK CHECK (Runs before tag verification) ---
  if (isGroup) {
    const groupState = getGroupState(jid);
    if (groupState.antiLink === 1 && WHATSAPP_LINK_REGEX.test(text)) {
      console.log(`[Anti-Link] WhatsApp link detected in ${jid}. Deleting message...`);
      await deleteMessage(sock, jid, msg);
      return;
    }
  }

  // --- BOT TRIGGER CHECK ---
  const rawBotId = sock.user?.id || '';
  const botJid = jidNormalizedUser(rawBotId);
  console.log('Bot JID (Normalized):', botJid);

  const contextInfo = msg.message.extendedTextMessage?.contextInfo;
  const mentionedJids = (contextInfo?.mentionedJid || []).map((id) => jidNormalizedUser(id));
  const quotedParticipant = contextInfo?.participant ? jidNormalizedUser(contextInfo.participant) : '';

  const isMentioned = botJid ? mentionedJids.includes(botJid) : false;
  const isQuoted = botJid ? quotedParticipant === botJid : false;
  const hasNameTag = text.toLowerCase().includes('rubix');

  console.log(`Check Results -> Mentioned: ${isMentioned}, Quoted: ${isQuoted}, Has Name: ${hasNameTag}`);

  if (!isMentioned && !isQuoted && !hasNameTag) {
    console.log('Result: Message ignored (Not tagged/mentioned).');
    return;
  }

  console.log('Result: Trigger accepted! Processing response...');

  const promptText = text.replace(/@\d+/g, '').replace(/rubix/gi, '').trim();
  const lowerPrompt = promptText.toLowerCase();

  // --- COMMAND INTERCEPTION (Anti-Link & Admin Actions) ---
  if (isGroup) {
    // Toggle Anti-Link
    if (lowerPrompt.includes('activate antilink') || lowerPrompt.includes('enable antilink') || lowerPrompt.includes('turn on antilink')) {
      const currentState = getGroupState(jid).antiLink;
      if (currentState === 1) {
        await sock.sendMessage(jid, { text: 'Anti-link protection is already active.' }, { quoted: msg });
      } else {
        setAntiLinkState(jid, 1);
        await sock.sendMessage(jid, { text: 'Anti-link protection activated [1]. Unauthorized group links will be deleted.' }, { quoted: msg });
      }
      return;
    }

    if (lowerPrompt.includes('deactivate antilink') || lowerPrompt.includes('disable antilink') || lowerPrompt.includes('turn off antilink')) {
      const currentState = getGroupState(jid).antiLink;
      if (currentState === 0) {
        await sock.sendMessage(jid, { text: 'Anti-link protection is already inactive.' }, { quoted: msg });
      } else {
        setAntiLinkState(jid, 0);
        await sock.sendMessage(jid, { text: 'Anti-link protection deactivated [0].' }, { quoted: msg });
      }
      return;
    }

    // Change Group Name
    const nameMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+name\s+to\s+(.+)/i);
    if (nameMatch && nameMatch[1]) {
      const newName = nameMatch[1].trim();
      const success = await updateGroupSubject(sock, jid, newName);
      const reply = success ? `Group name updated to: "${newName}"` : 'Failed to change group name. Make sure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // Change Group Description
    const descMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+description\s+to\s+(.+)/i);
    if (descMatch && descMatch[1]) {
      const newDesc = descMatch[1].trim();
      const success = await updateGroupDescription(sock, jid, newDesc);
      const reply = success ? 'Group description updated successfully.' : 'Failed to update description. Make sure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }
  }

  // --- PLACEHOLDER MESSAGE ---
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

  // --- GEMINI & MEDIA HANDLING ---
  try {
    const imageMsg = msg.message.imageMessage;
    const isPfpRequest = lowerPrompt.includes('group pfp') || lowerPrompt.includes('group icon') || lowerPrompt.includes('group photo');

    // Handle Group PFP Update
    if (isGroup && imageMsg && isPfpRequest) {
      const success = await updateGroupPfp(sock, jid, msg);
      const replyText = success ? 'Group profile picture updated successfully.' : 'Failed to update profile picture. Ensure I have admin permissions.';
      if (placeholderMsg && placeholderMsg.key) {
        await sock.sendMessage(jid, { text: replyText, edit: placeholderMsg.key });
      }
      return;
    }

    // Construct Gemini Prompt Payload (Supports Text & Vision)
    const contents: any[] = [];

    if (imageMsg) {
      const imageBuffer = await downloadMediaMessage(msg, 'buffer', {});
      contents.push({
        inlineData: {
          mimeType: imageMsg.mimetype || 'image/jpeg',
          data: imageBuffer.toString('base64')
        }
      });
    }

    const finalPrompt = promptText || (imageMsg ? 'Describe what is in this image.' : 'Hello!');
    contents.push(finalPrompt);

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: contents,
      config: {
        systemInstruction: personaText,
        temperature: 0.7
      }
    });

    const replyText = response.text || 'Process completed with no output.';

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
