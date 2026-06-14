declare namespace Express {
  interface Request {
    userId?: string;
    linkedinUserId?: string | null;
  }
}
