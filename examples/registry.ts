/**
 * Say once what your system has. A misspelt action, signal or challenge anywhere then fails to
 * compile, and each action's metadata has exactly these fields.
 */
import type {} from '@diegoaltoworks/guard';

declare module '@diegoaltoworks/guard' {
  interface Actions {
    lookup: { resource: 'order'; metadata: { postcode: string } };
    login: { resource: 'account'; metadata: { password: string } };
    changeEmail: {
      resource: 'account';
      metadata: { newEmail: string; sendBy?: 'email' | 'sms' | 'whatsapp' };
    };
    applyEmail: { resource: 'emailChange' };
  }
  interface Challenges {
    emailCode: true;
  }
}
