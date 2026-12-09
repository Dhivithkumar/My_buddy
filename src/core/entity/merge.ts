export interface MergeSourceLinkSnapshot {
  businessId: string;
  rawRecordId: string;
  matchMethod: string;
  matchConfidence: number;
  createdAt: string;
}

export interface MergeCampaignLinkSnapshot {
  campaignId: string;
  businessId: string;
  addedAt: string;
  stage: string;
}

export interface MergeAuditSnapshot {
  winnerBusinessId: string;
  loserBusinessId: string;
  mergeCandidateId: string | null;
  movedSourceLinks: MergeSourceLinkSnapshot[];
  movedCampaignLinks: MergeCampaignLinkSnapshot[];
  loserPreviousMergedIntoId: string | null;
}
