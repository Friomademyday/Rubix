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
    // Extract image message whether sent directly or as a quoted reply
    const imageMsg = 
      msg.message?.imageMessage || 
      msg.message?.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage;

    if (!imageMsg) {
      console.error('No image content found in message or quoted message.');
      return false;
    }

    // Construct valid media object for downloadMediaMessage
    const downloadTarget: WAMessage = msg.message?.imageMessage 
      ? msg 
      : {
          key: {
            remoteJid: jid,
            id: msg.message?.extendedTextMessage?.contextInfo?.stanzaId,
            participant: msg.message?.extendedTextMessage?.contextInfo?.participant
          },
          message: { imageMessage: imageMsg }
        };

    const buffer = await downloadMediaMessage(downloadTarget, 'buffer', {});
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
