import {HttpError} from 'routing-controllers';

/** 410 for submitting a practice attempt after its 24 hours (or that no longer exists). */
export class PracticeExpiredError extends HttpError {
  constructor() {
    super(
      410,
      'This practice attempt has expired. Start a new one to practise again.',
    );
    Object.setPrototypeOf(this, PracticeExpiredError.prototype);
    this.name = 'PRACTICE_EXPIRED';
  }
}
