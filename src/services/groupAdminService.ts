import { WASocket, WAMessage, downloadMediaMessage, jidNormalizedUser } from '@whiskeysockets/baileys';

export async function updateGroupSubject(sock: WASocket, jid: string, newName: string): Promise<boolean> {
  try {
    await sock.groupUpdateSubject(jid, newName);
    return true;
  } catch (err) {
    console.error('Failed to update group subject:', err);
    return false;
  }
}

export async function updateGroupDescription(sock: WASocket, jid: string, newDesc: string): Promise<boolean> {
  try {
    await sock.groupUpdateDescription(jid, newDesc);
    return true;
  } catch (err) {
    console.error('Failed to update group description:', err);
    return false;
  }
}

export async function updateGroupPfp(sock: WASocket, jid: string, msg: WAMessage): Promise<boolean> {
  try {
    const buffer = await downloadMediaMessage(msg, 'buffer', {});
    await sock.updateProfilePicture(jid, buffer);
    return true;
  } catch (err) {
    console.error('Failed to update group PFP:', err);
    return false;
  }
}

export async function deleteMessage(sock: WASocket, jid: string, msg: WAMessage): Promise<boolean> {
  try {
    if (msg.key) {
      await sock.sendMessage(jid, { delete: msg.key });
      return true;
    }
    return false;
  } catch (err) {
    console.error('Failed to delete message:', err);
    return false;
  }
}

// --- NEW ADMIN ACTIONS ---

export async function kickParticipants(sock: WASocket, jid: string, participants: string[]): Promise<boolean> {
  try {
    await sock.groupParticipantsUpdate(jid, participants, 'remove');
    return true;
  } catch (err) {
    console.error('Failed to kick participant(s):', err);
    return false;
  }
}

export async function promoteParticipants(sock: WASocket, jid: string, participants: string[]): Promise<boolean> {
  try {
    await sock.groupParticipantsUpdate(jid, participants, 'promote');
    return true;
  } catch (err) {
    console.error('Failed to promote participant(s):', err);
    return false;
  }
}

export async function demoteParticipants(sock: WASocket, jid: string, participants: string[]): Promise<boolean> {
  try {
    await sock.groupParticipantsUpdate(jid, participants, 'demote');
    return true;
  } catch (err) {
    console.error('Failed to demote participant(s):', err);
    return false;
  }
}

export async function setGroupSetting(sock: WASocket, jid: string, setting: 'announcement' | 'not_announcement'): Promise<boolean> {
  try {
    await sock.groupSettingUpdate(jid, setting);
    return true;
  } catch (err) {
    console.error(`Failed to update group setting to ${setting}:`, err);
    return false;
  }
}

export async function revokeGroupInviteLink(sock: WASocket, jid: string): Promise<string | null> {
  try {
    const newCode = await sock.groupRevokeInvite(jid);
    return `https://chat.whatsapp.com/${newCode}`;
  } catch (err) {
    console.error('Failed to revoke group link:', err);
    return null;
  }
}

export async function getGroupInviteLink(sock: WASocket, jid: string): Promise<string | null> {
  try {
    const code = await sock.groupInviteCode(jid);
    return `https://chat.whatsapp.com/${code}`;
  } catch (err) {
    console.error('Failed to get group invite code:', err);
    return null;
  }
}

export async function isSenderAdmin(sock: WASocket, jid: string, senderJid: string): Promise<boolean> {
  try {
    const groupMetadata = await sock.groupMetadata(jid);
    const normalizedSender = jidNormalizedUser(senderJid);
    const participant = groupMetadata.participants.find(p => jidNormalizedUser(p.id) === normalizedSender);
    return participant?.admin === 'admin' || participant?.admin === 'superadmin';
  } catch (err) {
    console.error('Failed to fetch group metadata:', err);
    return false;
  }
  }
