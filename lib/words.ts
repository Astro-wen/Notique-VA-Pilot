/** What the server says when a VA asks for something of a User who is not theirs any more. The page knows it by these words. */
export const NOT_YOURS = "This User is not assigned to you.";

/** The same for a User whose account an admin closed. */
export const USER_CLOSED = "This account is closed.";

/** Whether that is why a request was refused. */
export const userGone = (said: string | null | undefined): boolean => said === NOT_YOURS || said === USER_CLOSED;
