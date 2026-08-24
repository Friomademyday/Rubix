import { WASocket, WAMessage, isJidGroup, jidNormalizedUser, downloadMediaMessage } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { loadPersona } from '../utils/persona.js';
import { getGroupState, setAntiLinkState } from '../config/groupState.js';
import {
  updateGroupSubject,
  updateGroupDescription,
  updateGroupPfp,
  deleteMessage,
  setGroupMute,
  revokeGroupLink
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

  // Debug log: print every raw message received
  console.log('--- Incoming Message Detected ---');
  console.log('From JID:', jid);
  console.log('Is Group:', isGroup);

  // Extract text content from common message types
  const text =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    '';

  console.log('Message Text:', text);

  // --- PASSIVE ANTI-LINK CHECK (Runs before tag verification) ---
  if (isGroup) {
    const groupState = getGroupState(jid);
    if (groupState.antiLink === 1 && WHATSAPP_LINK_REGEX.test(text)) {
      console.log(`[Anti-Link Active] WhatsApp link detected in ${jid}. Deleting...`);
      await deleteMessage(sock, jid, msg);
      return;
    }
  }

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
  const lowerPrompt = promptText.toLowerCase();

  // --- DIRECT ADMIN ACTIONS (Execution without invoking AI model) ---
  if (isGroup) {
    const groupState = getGroupState(jid);

    // 1. Anti-Link Toggle
    if (lowerPrompt.includes('activate antilink') || lowerPrompt.includes('enable antilink') || lowerPrompt.includes('turn on antilink')) {
      if (groupState.antiLink === 1) {
        await sock.sendMessage(jid, { text: 'Anti-link is already enabled.' }, { quoted: msg });
      } else {
        setAntiLinkState(jid, 1);
        await sock.sendMessage(jid, { text: 'Anti-link protection enabled [1]. Unauthorized links will be auto-deleted.' }, { quoted: msg });
      }
      return;
    }

    if (lowerPrompt.includes('deactivate antilink') || lowerPrompt.includes('disable antilink') || lowerPrompt.includes('turn off antilink')) {
      if (groupState.antiLink === 0) {
        await sock.sendMessage(jid, { text: 'Anti-link is already disabled.' }, { quoted: msg });
      } else {
        setAntiLinkState(jid, 0);
        await sock.sendMessage(jid, { text: 'Anti-link protection disabled [0].' }, { quoted: msg });
      }
      return;
    }

    // 2. Mute / Unmute Group
    if (lowerPrompt.includes('mute group') || lowerPrompt.includes('close group') || lowerPrompt.includes('admin chat only')) {
      const success = await setGroupMute(sock, jid, true);
      const reply = success ? 'Group muted. Only admins can send messages now.' : 'Failed to mute group. Ensure I am a group admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    if (lowerPrompt.includes('unmute group') || lowerPrompt.includes('open group') || lowerPrompt.includes('everyone can chat')) {
      const success = await setGroupMute(sock, jid, false);
      const reply = success ? 'Group unmuted. All participants can send messages now.' : 'Failed to unmute group. Ensure I am a group admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // 3. Reset Group Invite Link
    if (lowerPrompt.includes('reset link') || lowerPrompt.includes('revoke link') || lowerPrompt.includes('reset group link')) {
      const newLink = await revokeGroupLink(sock, jid);
      const reply = newLink ? `Group link has been reset. New link:\n${newLink}` : 'Failed to reset group link. Ensure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // 4. Change Group Name
    const nameMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+name\s+to\s+(.+)/i);
    if (nameMatch && nameMatch[1]) {
      const newName = nameMatch[1].trim();
      const success = await updateGroupSubject(sock, jid, newName);
      const reply = success ? `Group name updated to: "${newName}"` : 'Failed to update group name. Ensure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // 5. Change Group Description
    const descMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+description\s+to\s+(.+)/i);
    if (descMatch && descMatch[1]) {
      const newDesc = descMatch[1].trim();
      const success = await updateGroupDescription(sock, jid, newDesc);
      const reply = success ? 'Group description updated successfully.' : 'Failed to update group description. Ensure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }
  }

  // --- AI PROCESSING (TEXT + MULTIMODAL VISION) ---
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
    // Detect image either attached directly OR quoted/replied to
    const targetImageMsg = 
      msg.message?.imageMessage || 
      msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage;

    const targetDownloadMsg: WAMessage | null = msg.message?.imageMessage
      ? msg
      : targetImageMsg
      ? {
          key: {
            remoteJid: jid,
            id: msg.message?.extendedTextMessage?.contextInfo?.stanzaId,
            participant: msg.message?.extendedTextMessage?.contextInfo?.participant
          },
          message: { imageMessage: targetImageMsg }
        }
      : null;

    const isPfpRequest = lowerPrompt.includes('group pfp') || lowerPrompt.includes('group icon') || lowerPrompt.includes('group photo');

    // Handle Group Profile Picture updates
    if (isGroup && targetImageMsg && targetDownloadMsg && isPfpRequest) {
      const success = await updateGroupPfp(sock, jid, msg);
      const replyText = success 
        ? 'Group profile picture updated successfully.' 
        : 'Failed to update group PFP. Make sure I am a group admin and the image is valid.';
      
      if (placeholderMsg && placeholderMsg.key) {
        await sock.sendMessage(jid, { text: replyText, edit: placeholderMsg.key });
      }
      return;
    }

    // Prepare contents array for Gemini Vision
    const contents: any[] = [];

    if (targetImageMsg && targetDownloadMsg) {
      console.log('Image detected. Downloading media buffer...');
      const imageBuffer = await downloadMediaMessage(targetDownloadMsg, 'buffer', {});
      contents.push({
        inlineData: {
          mimeType: targetImageMsg.mimetype || 'image/jpeg',
          data: imageBuffer.toString('base64')
        }
      });
    }

    // NEW (Fixed):
const finalPrompt = promptText || (targetImageMsg ? 'Describe what is in this image in detail.' : 'Hello!');
    contents.push(finalPrompt);

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: contents,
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
