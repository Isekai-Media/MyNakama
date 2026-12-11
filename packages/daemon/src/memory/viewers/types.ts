export interface ViewerFrontmatter {
  id: string;
  platform: string;
  username: string;
  display: string;
  first_seen: string;
  last_seen: string;
  visits_total: number;
  tags?: string[];
  preferred_personas?: string[];
  /** The knowledge root's note fields (Nakama Knowledge Root): the note type, the Memories domain, the platform's own
   *  id as DATA (the file name is its hash), and the display name as an alias for the notes app. */
  type?: 'viewer';
  category?: 'people';
  viewer_id?: string;
  aliases?: string[];
}

export interface ViewerRecord {
  frontmatter: ViewerFrontmatter;
  /** Full markdown body — everything after the closing `---`. */
  body: string;
  /** Resolved absolute path on disk. */
  path: string;
}
