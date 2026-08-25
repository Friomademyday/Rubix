import { WASocket, WAMessage, isJidGroup, jidNormalizedUser } from '@whiskeysockets/baileys';

export interface GroupContextInfo {
  isGroup: boolean;
  senderJid: string;
  senderName: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  groupSubject?: string;
  groupDescription?: string;
  memberCount?: number;
  creationTime?: string;
  ownerJid?: string;
  adminList?: string[];
}

export async function getChatContext(
  sock: WASocket,
  msg: WAMessage
): Promise<GroupContextInfo> {
  const jid = msg.key.remoteJid || '';
  const isGroup = isJidGroup(jid);

  const rawSender = msg.key.participant || msg.key.remoteJid || '';
  const senderJid = jidNormalizedUser(rawSender);
  const senderName = msg.pushName || senderJid.split('@')[0] || 'User';

  if (!isGroup) {
    return {
      isGroup: false,
      senderJid,
      senderName,
      isAdmin: false,
      isSuperAdmin: false
    };
  }

  try {
    const metadata = await sock.groupMetadata(jid);
    const participants = metadata.participants || [];

    const participant = participants.find(
      (p) => jidNormalizedUser(p.id) === senderJid
    );

    const isAdmin = participant?.admin === 'admin' || participant?.admin === 'superadmin';
    const isSuperAdmin = participant?.admin === 'superadmin';

    const adminList = participants
      .filter((p) => p.admin === 'admin' || p.admin === 'superadmin')
      .map((p) => jidNormalizedUser(p.id));

    const creationDate = metadata.creation
      ? new Date(metadata.creation * 1000).toISOString().split('T')[0]
      : 'Unknown';

    return {
      isGroup: true,
      senderJid,
      senderName,
      isAdmin,
      isSuperAdmin,
      groupSubject: metadata.subject,
      groupDescription: metadata.desc || 'No description',
      memberCount: participants.length,
      creationTime: creationDate,
      ownerJid: metadata.owner ? jidNormalizedUser(metadata.owner) : 'Unknown',
      adminList
    };
  } catch (error) {
    console.error(`Failed to fetch group metadata for ${jid}:`, error);
    return {
      isGroup: true,
      senderJid,
      senderName,
      isAdmin: false,
      isSuperAdmin: false
    };
  }
}

export function formatContextForAI(context: GroupContextInfo): string {
  if (!context.isGroup) {
    return `[ENVIRONMENT: DIRECT CHAT (PM)]\nSender: ${context.senderName} (${context.senderJid})`;
  }

  return `[ENVIRONMENT: GROUP CHAT]
Group Name: ${context.groupSubject}
Total Members: ${context.memberCount}
Created On: ${context.creationTime}
Group Owner: ${context.ownerJid}
Active Sender: ${context.senderName} (${context.senderJid})
Is Sender Admin: ${context.isAdmin ? 'YES' : 'NO'}`;
}
