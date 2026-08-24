import { WASocket, WAMessage, isJidGroup, jidNormalizedUser, downloadMediaMessage } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { loadPersona } from '../utils/persona.js';
import { getGroupState, setAntiLinkState } from '../config/groupState.js';
import {
  updateGroupSubject,
  updateGroupDescription,
  updateGroupPfp,
  deleteMessage,
  kickParticipants,
  promoteParticipants,
  demoteParticipants,
  setGroupSetting,
  revokeGroupInviteLink,
  getGroupInviteLink,
  isSenderAdmin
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

  const senderJid = msg.key.participant || msg.key.remoteJid || '';

  // --- ANTI-LINK ENFORCEMENT (Whitelisted for Admins) ---
  if (isGroup) {
    const groupState = getGroupState(jid);
    if (groupState.antiLink === 1 && WHATSAPP_LINK_REGEX.test(text)) {
      const senderIsAdmin = await isSenderAdmin(sock, jid, senderJid);
      if (!senderIsAdmin) {
        console.log(`[Anti-Link] Deleting link sent by non-admin: ${senderJid}`);
        await deleteMessage(sock, jid, msg);
        return;
      }
      console.log(`[Anti-Link] Link ignored because sender is admin.`);
    }
  }

  // --- BOT TRIGGER CHECK ---
  const rawBotId = sock.user?.id || '';
  const botJid = jidNormalizedUser(rawBotId);
  const contextInfo = msg.message.extendedTextMessage?.contextInfo;
  const mentionedJids = (contextInfo?.mentionedJid || []).map((id) => jidNormalizedUser(id));
  const quotedParticipant = contextInfo?.participant ? jidNormalizedUser(contextInfo.participant) : '';

  const isMentioned = botJid ? mentionedJids.includes(botJid) : false;
  const isQuoted = botJid ? quotedParticipant === botJid : false;
  const hasNameTag = text.toLowerCase().includes('rubix');

  if (!isMentioned && !isQuoted && !hasNameTag) return;

  console.log('Result: Trigger accepted! Processing response...');

  const promptText = text.replace(/@\d+/g, '').replace(/rubix/gi, '').trim();
  const lowerPrompt = promptText.toLowerCase();

  // Extract target participants (either from @mentions excluding the bot, or from quoted messages)
  const targetMentions = mentionedJids.filter(id => id !== botJid);
  if (quotedParticipant && quotedParticipant !== botJid && !targetMentions.includes(quotedParticipant)) {
    targetMentions.push(quotedParticipant);
  }

  // --- COMMAND INTERCEPTION (Admin Actions) ---
  if (isGroup) {
    // 1. Kick / Remove Users
    if (lowerPrompt.startsWith('kick') || lowerPrompt.startsWith('remove')) {
      if (targetMentions.length === 0) {
        await sock.sendMessage(jid, { text: 'Mention or reply to the user you want to kick.' }, { quoted: msg });
        return;
      }
      const success = await kickParticipants(sock, jid, targetMentions);
      const reply = success ? 'Target user(s) removed.' : 'Failed to kick user(s). Ensure I am an admin and target is not superadmin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // 2. Promote / Demote
    if (lowerPrompt.startsWith('promote')) {
      if (targetMentions.length === 0) {
        await sock.sendMessage(jid, { text: 'Mention or reply to the user you want to promote.' }, { quoted: msg });
        return;
      }
      const success = await promoteParticipants(sock, jid, targetMentions);
      await sock.sendMessage(jid, { text: success ? 'User(s) promoted to admin.' : 'Failed to promote user(s).' }, { quoted: msg });
      return;
    }

    if (lowerPrompt.startsWith('demote')) {
      if (targetMentions.length === 0) {
        await sock.sendMessage(jid, { text: 'Mention or reply to the user you want to demote.' }, { quoted: msg });
        return;
      }
      const success = await demoteParticipants(sock, jid, targetMentions);
      await sock.sendMessage(jid, { text: success ? 'User(s) demoted from admin.' : 'Failed to demote user(s).' }, { quoted: msg });
      return;
    }

    // 3. Lock / Unlock Group Chat
    if (lowerPrompt.includes('lock group') || lowerPrompt.includes('close group') || lowerPrompt.includes('admin only')) {
      const success = await setGroupSetting(sock, jid, 'announcement');
      await sock.sendMessage(jid, { text: success ? 'Group locked. Only admins can send messages.' : 'Failed to lock group. Ensure I am an admin.' }, { quoted: msg });
      return;
    }

    if (lowerPrompt.includes('unlock group') || lowerPrompt.includes('open group')) {
      const success = await setGroupSetting(sock, jid, 'not_announcement');
      await sock.sendMessage(jid, { text: success ? 'Group unlocked. All participants can send messages.' : 'Failed to unlock group. Ensure I am an admin.' }, { quoted: msg });
      return;
    }

    // 4. Revoke / Reset Link
    if (lowerPrompt.includes('reset link') || lowerPrompt.includes('revoke link') || lowerPrompt.includes('new link')) {
      const newLink = await revokeGroupInviteLink(sock, jid);
      const reply = newLink ? `Group invite link has been reset:\n${newLink}` : 'Failed to reset link. Ensure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // 5. Get Active Group Link
    if (lowerPrompt.includes('get link') || lowerPrompt.includes('group link')) {
      const link = await getGroupInviteLink(sock, jid);
      const reply = link ? `Group invite link:\n${link}` : 'Failed to fetch link. Ensure I am an admin.';
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
      return;
    }

    // 6. Anti-Link Toggle
    if (lowerPrompt.includes('activate antilink') || lowerPrompt.includes('enable antilink') || lowerPrompt.includes('turn on antilink')) {
      setAntiLinkState(jid, 1);
      await sock.sendMessage(jid, { text: 'Anti-link protection activated [1]. Non-admin links will be deleted.' }, { quoted: msg });
      return;
    }

    if (lowerPrompt.includes('deactivate antilink') || lowerPrompt.includes('disable antilink') || lowerPrompt.includes('turn off antilink')) {
      setAntiLinkState(jid, 0);
      await sock.sendMessage(jid, { text: 'Anti-link protection deactivated [0].' }, { quoted: msg });
      return;
    }

    // 7. Change Group Name
    const nameMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+name\s+to\s+(.+)/i);
    if (nameMatch && nameMatch[1]) {
      const newName = nameMatch[1].trim();
      const success = await updateGroupSubject(sock, jid, newName);
      await sock.sendMessage(jid, { text: success ? `Group name updated to: "${newName}"` : 'Failed to change group name.' }, { quoted: msg });
      return;
    }

    // 8. Change Group Description
    const descMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+description\s+to\s+(.+)/i);
    if (descMatch && descMatch[1]) {
      const newDesc = descMatch[1].trim();
      const success = await updateGroupDescription(sock, jid, newDesc);
      await sock.sendMessage(jid, { text: success ? 'Group description updated.' : 'Failed to update description.' }, { quoted: msg });
      return;
    }
  }

  // --- PLACEHOLDER & AI PROCESSING ---
  let placeholderMsg;
  try {
    placeholderMsg = await sock.sendMessage(jid, { text: '_rubixing..._' }, { quoted: msg });
  } catch (err) {
    console.error('Failed to send placeholder message:', err);
    return;
  }

  try {
    const imageMsg = msg.message.imageMessage;
    const isPfpRequest = lowerPrompt.includes('group pfp') || lowerPrompt.includes('group icon') || lowerPrompt.includes('group photo');

    if (isGroup && imageMsg && isPfpRequest) {
      const success = await updateGroupPfp(sock, jid, msg);
      const replyText = success ? 'Group profile picture updated.' : 'Failed to update profile picture.';
      if (placeholderMsg?.key) {
        await sock.sendMessage(jid, { text: replyText, edit: placeholderMsg.key });
      }
      return;
    }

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

    const finalPrompt = promptText || (imageMsg ? 'Describe this image.' : 'Hello!');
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
      await sock.sendMessage(jid, { text: replyText, edit: placeholderMsg.key });
    }
  } catch (error) {
    console.error('Error in Gemini processing:', error);
    if (placeholderMsg && placeholderMsg.key) {
      await sock.sendMessage(jid, { text: 'System execution error occurred.', edit: placeholderMsg.key });
    }
  }
    }
