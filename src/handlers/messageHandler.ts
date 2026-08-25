import { WASocket, WAMessage, isJidGroup, jidNormalizedUser, downloadMediaMessage } from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { loadPersona } from '../utils/persona.js';
import { getGroupState, setAntiLinkState } from '../config/groupState.js';
import { getChatContext, formatContextForAI } from '../services/groupContextService.js';
import {
  updateGroupSubject,
  updateGroupDescription,
  updateGroupPfp,
  deleteMessage,
  setGroupMute,
  revokeGroupLink,
  getGroupInviteLink,
  executeTagAll,
  executeHideTag,
  promoteUsers,
  demoteUsers,
  handleJoinRequests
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

  const text =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    '';

  // --- PASSIVE ANTI-LINK CHECK ---
  if (isGroup) {
    const groupState = getGroupState(jid);
    if (groupState.antiLink === 1 && WHATSAPP_LINK_REGEX.test(text)) {
      await deleteMessage(sock, jid, msg);
      return;
    }
  }

  // Target matching checks
  const rawBotId = sock.user?.id || '';
  const botJid = jidNormalizedUser(rawBotId);
  const contextInfo = msg.message.extendedTextMessage?.contextInfo;
  
  const mentionedJids = (contextInfo?.mentionedJid || []).map((id) => jidNormalizedUser(id));
  const quotedParticipant = contextInfo?.participant ? jidNormalizedUser(contextInfo.participant) : '';

  const isMentioned = botJid ? mentionedJids.includes(botJid) : false;
  const isQuoted = botJid ? quotedParticipant === botJid : false;
  const hasNameTag = text.toLowerCase().includes('rubix');

  // Ignore if not directed at Rubix
  if (!isMentioned && !isQuoted && !hasNameTag) return;

  const promptText = text.replace(/@\d+/g, '').replace(/rubix/gi, '').trim();
  const lowerPrompt = promptText.toLowerCase();

  // FETCH GROUP & USER CONTEXT
  const contextData = await getChatContext(sock, msg);

  // --- DIRECT ADMIN ACTIONS (Execution guarded by Admin Verification) ---
  if (isGroup) {
    const groupState = getGroupState(jid);

    // Guard helper for direct admin commands
    const checkAdmin = async (): Promise<boolean> => {
      if (!contextData.isAdmin) {
        await sock.sendMessage(
          jid,
          { text: `Access denied, ${contextData.senderName}. This command requires group admin privileges.` },
          { quoted: msg }
        );
        return false;
      }
      return true;
    };

    // Anti-Link Controls
    if (lowerPrompt.includes('activate antilink') || lowerPrompt.includes('enable antilink')) {
      if (!(await checkAdmin())) return;
      setAntiLinkState(jid, 1);
      await sock.sendMessage(jid, { text: 'Anti-link protection enabled [1].' }, { quoted: msg });
      return;
    }

    if (lowerPrompt.includes('deactivate antilink') || lowerPrompt.includes('disable antilink')) {
      if (!(await checkAdmin())) return;
      setAntiLinkState(jid, 0);
      await sock.sendMessage(jid, { text: 'Anti-link protection disabled [0].' }, { quoted: msg });
      return;
    }

    // Mute / Unmute
    if (lowerPrompt.includes('mute group') || lowerPrompt.includes('close group')) {
      if (!(await checkAdmin())) return;
      const success = await setGroupMute(sock, jid, true);
      await sock.sendMessage(
        jid,
        { text: success ? 'Group muted.' : 'Failed to mute. Verify my admin permissions.' },
        { quoted: msg }
      );
      return;
    }

    if (lowerPrompt.includes('unmute group') || lowerPrompt.includes('open group')) {
      if (!(await checkAdmin())) return;
      const success = await setGroupMute(sock, jid, false);
      await sock.sendMessage(
        jid,
        { text: success ? 'Group unmuted.' : 'Failed to unmute. Verify my admin permissions.' },
        { quoted: msg }
      );
      return;
    }

    // TagAll & HideTag
    if (lowerPrompt.startsWith('tagall') || lowerPrompt.startsWith('everyone')) {
      if (!(await checkAdmin())) return;
      const announcement = promptText.replace(/^(tagall|everyone)\s*/i, '');
      await executeTagAll(sock, jid, announcement);
      return;
    }

    if (lowerPrompt.startsWith('hidetag')) {
      if (!(await checkAdmin())) return;
      const announcement = promptText.replace(/^hidetag\s*/i, '') || 'Attention everyone!';
      await executeHideTag(sock, jid, announcement);
      return;
    }

    // Invite Links
    if (lowerPrompt.includes('get link') || lowerPrompt.includes('group link')) {
      const link = await getGroupInviteLink(sock, jid);
      await sock.sendMessage(
        jid,
        { text: link ? `Group Invite Link:\n${link}` : 'Failed to fetch link. Am I an admin?' },
        { quoted: msg }
      );
      return;
    }

    if (lowerPrompt.includes('reset link') || lowerPrompt.includes('revoke link')) {
      if (!(await checkAdmin())) return;
      const newLink = await revokeGroupLink(sock, jid);
      await sock.sendMessage(
        jid,
        { text: newLink ? `Link reset. New link:\n${newLink}` : 'Failed to reset link.' },
        { quoted: msg }
      );
      return;
    }

    // Pending Member Approvals
    if (lowerPrompt.includes('accept all requests') || lowerPrompt.includes('approve all requests')) {
      if (!(await checkAdmin())) return;
      const result = await handleJoinRequests(sock, jid, 'approve');
      await sock.sendMessage(jid, { text: result }, { quoted: msg });
      return;
    }

    if (lowerPrompt.includes('decline all requests') || lowerPrompt.includes('reject all requests')) {
      if (!(await checkAdmin())) return;
      const result = await handleJoinRequests(sock, jid, 'reject');
      await sock.sendMessage(jid, { text: result }, { quoted: msg });
      return;
    }

    // Promote / Demote
    const targetJids = mentionedJids.filter((id) => id !== botJid);
    if (quotedParticipant && quotedParticipant !== botJid) {
      targetJids.push(quotedParticipant);
    }

    if (lowerPrompt.includes('promote')) {
      if (!(await checkAdmin())) return;
      if (targetJids.length === 0) {
        await sock.sendMessage(jid, { text: 'Mention or quote a user to promote.' }, { quoted: msg });
        return;
      }
      const success = await promoteUsers(sock, jid, targetJids);
      await sock.sendMessage(
        jid,
        { text: success ? 'User(s) promoted to admin.' : 'Failed to promote.' },
        { quoted: msg }
      );
      return;
    }

    if (lowerPrompt.includes('demote')) {
      if (!(await checkAdmin())) return;
      if (targetJids.length === 0) {
        await sock.sendMessage(jid, { text: 'Mention or quote an admin to demote.' }, { quoted: msg });
        return;
      }
      const success = await demoteUsers(sock, jid, targetJids);
      await sock.sendMessage(
        jid,
        { text: success ? 'User(s) demoted.' : 'Failed to demote.' },
        { quoted: msg }
      );
      return;
    }

    // Group Subject / Description / PFP
    const nameMatch = promptText.match(/(?:change|set|rename)\s+(?:the\s+)?group\s+name\s+(?:to\s+)?(.+)/i);
    if (nameMatch && nameMatch[1]) {
      if (!(await checkAdmin())) return;
      const newName = nameMatch[1].trim();
      const success = await updateGroupSubject(sock, jid, newName);
      await sock.sendMessage(
        jid,
        { text: success ? `Group name updated to: "${newName}"` : 'Failed to update group name.' },
        { quoted: msg }
      );
      return;
    }

    const descMatch = promptText.match(/(?:change|set)\s+(?:the\s+)?group\s+description\s+to\s+(.+)/i);
    if (descMatch && descMatch[1]) {
      if (!(await checkAdmin())) return;
      const newDesc = descMatch[1].trim();
      const success = await updateGroupDescription(sock, jid, newDesc);
      await sock.sendMessage(
        jid,
        { text: success ? 'Group description updated successfully.' : 'Failed to update description.' },
        { quoted: msg }
      );
      return;
    }

    const imageMsg = msg.message.imageMessage;
    const isPfpRequest =
      lowerPrompt.includes('pfp') ||
      lowerPrompt.includes('icon') ||
      lowerPrompt.includes('photo') ||
      lowerPrompt.includes('picture') ||
      lowerPrompt.includes('avatar');

    if (imageMsg && isPfpRequest) {
      if (!(await checkAdmin())) return;
      const success = await updateGroupPfp(sock, jid, msg);
      await sock.sendMessage(
        jid,
        { text: success ? 'Group profile picture updated successfully.' : 'Failed to update profile picture.' },
        { quoted: msg }
      );
      return;
    }
  }

  // --- AI PROCESSING (Single Message Body + Quoted Context) ---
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
    const imageMsg = msg.message.imageMessage;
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

    // Read highlighted/quoted message if present
    let quotedMessageText = '';
    if (contextInfo?.quotedMessage) {
      quotedMessageText =
        contextInfo.quotedMessage.conversation ||
        contextInfo.quotedMessage.extendedTextMessage?.text ||
        contextInfo.quotedMessage.imageMessage?.caption ||
        contextInfo.quotedMessage.videoMessage?.caption ||
        '';
    }

    const environmentBlock = formatContextForAI(contextData);

    const fullSystemInstruction = `${personaText}

=== ENVIRONMENT DATA ===
${environmentBlock}

Answer the active user using your persona while maintaining awareness of the chat environment context.`;

    let finalPrompt = promptText || (imageMsg ? 'Describe what is in this image.' : 'Hello!');

    if (quotedMessageText) {
      finalPrompt = `[HIGHLIGHTED/QUOTED MESSAGE BEING REPLIED TO]: "${quotedMessageText}"\n\n[USER QUESTION/COMMAND]: ${finalPrompt}`;
    }

    contents.push(finalPrompt);

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents,
      config: {
        systemInstruction: fullSystemInstruction,
        temperature: 0.7,
        maxOutputTokens: 300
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
