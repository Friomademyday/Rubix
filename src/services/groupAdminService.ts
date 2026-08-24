import { WASocket, WAMessage, downloadMediaMessage } from '@whiskeysockets/baileys';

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

export async function setGroupMute(sock: WASocket, jid: string, mute: boolean): Promise<boolean> {
  try {
    // 'announcement' allows only admins to send messages (mutes the group for regular users)
    // 'not_announcement' opens the chat for everyone
    const setting = mute ? 'announcement' : 'not_announcement';
    await sock.groupSettingUpdate(jid, setting);
    return true;
  } catch (err) {
    console.error(`Failed to ${mute ? 'mute' : 'unmute'} group:`, err);
    return false;
  }
}

export async function revokeGroupLink(sock: WASocket, jid: string): Promise<string | null> {
  try {
    const newCode = await sock.groupRevokeInvite(jid);
    return `https://chat.whatsapp.com/${newCode}`;
  } catch (err) {
    console.error('Failed to revoke group link:', err);
    return null;
  }
}
