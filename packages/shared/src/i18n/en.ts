export const en = {
  app: { adminTitle: 'IT EYES — Admin', trayTitle: 'IT EYES' },
  common: { language: 'Language', save: 'Save', cancel: 'Cancel', back: 'Back', search: 'Search', loading: 'Loading…', never: 'never', yes: 'Yes', no: 'No', error: 'Error' },
  login: {
    title: 'Admin sign-in', username: 'Username', password: 'Password', totp: 'Authenticator code (or recovery code)',
    submit: 'Sign in', failed: 'Sign-in failed. Check your details.', locked: 'Account locked. Try again after {{until}}.',
    notConfigured: 'This app is not configured yet. Put the admin bundle file at: {{path}}',
  },
  nav: { dashboard: 'Dashboard', pending: 'New PCs', audit: 'Audit log', settings: 'Settings', logout: 'Sign out' },
  dashboard: {
    title: 'All PCs', filterAll: 'All', filterOnline: 'Online', filterOffline: 'Offline', filterProblems: 'Needs attention',
    colUser: 'User', colPc: 'PC name', colIp: 'IP', colStatus: 'Status', colCpu: 'CPU', colRam: 'RAM', colDisk: 'Disk free',
    colOs: 'Windows', colBoot: 'Last boot', colProblems: 'Problems', online: 'Online', offline: 'Offline', empty: 'No PCs yet.',
    summary: 'Total: {{total}} · Online: {{online}} · Red: {{red}} · Orange: {{orange}}',
  },
  health: {
    offline: 'PC is offline', diskLow: 'Low disk space on {{p}}', cpuHigh: 'High CPU', ramHigh: 'High memory use', openProblems: 'Open problems',
  },
  device: {
    history: 'Last 7 days', cpu: 'CPU %', ram: 'RAM %', disk: 'Lowest disk free %', software: 'Installed software',
    swName: 'Name', swVersion: 'Version', swPublisher: 'Publisher', swInstalled: 'Installed', enrolled: 'Enrolled', lastSeen: 'Last seen',
    revoke: 'Revoke this PC', revokeConfirm: 'Revoke {{name}}? It will be disconnected and must be enrolled again.', noData: 'No data yet.',
  },
  pending: {
    title: 'PCs waiting for approval', explain: 'Approve only PCs you installed. Compare the fingerprint with the one shown on the PC.',
    approve: 'Approve', reject: 'Reject', fingerprint: 'Fingerprint', requested: 'Requested', empty: 'No PCs waiting.',
  },
  audit: { title: 'Audit log', time: 'Time', actor: 'Who', action: 'Action', target: 'Target', details: 'Details' },
  tray: {
    statusConnected: 'Connected to IT support', statusDisconnected: 'Not connected to IT support', statusPending: 'Waiting for IT to approve this PC',
    openPrivacy: 'What IT EYES collects', quit: 'Close',
  },
  privacy: {
    title: 'IT EYES on this PC',
    intro: 'Your company uses IT EYES so the IT team can find and fix PC problems quickly.',
    collectTitle: 'What is collected',
    collect1: 'PC health: CPU, memory, disk space, Windows version, start time, network address.',
    collect2: 'The list of installed programs.',
    collect3: 'Warnings from Windows (for example disk or update errors).',
    collect4: 'Messages and screenshots you choose to send to IT.',
    notTitle: 'What is never collected',
    not1: 'No keystrokes, no webcam, no microphone, no screen recording.',
    screenTitle: 'Who can see your screen',
    screen1: 'Only the IT administrator ({{admin}}).',
    screen2: 'You will always see a banner with their name while they view your screen.',
    screen3: 'To control your PC, they must ask you first. If nobody is at the PC, a notice is shown and the reason is recorded.',
    logTitle: 'Everything is recorded',
    log1: 'Every screen view, remote control session, command and file transfer is written to an audit log.',
    accept: 'I understand',
  },
};
export type Resources = typeof en;
