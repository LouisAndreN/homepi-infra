// The shield of the top bar (v1.99.0): one state for the security of the home. Pure, unit-tested with node
// (tests/security.test.mjs).
//   'bad'     a security service is stopped, or an alert about the protection itself is firing
//   'unknown' Prometheus cannot be read, or the figures come from the offline copy: never green without proof
//   'ok'      otherwise. Blocked attempts do not count: a block is the protection working.
export const SECURITY_ALERTS = ['CrowdSecDown', 'AuditdDown', 'NetBirdDown', 'AutheliaDown', 'StepCADown', 'FirewallTableMissing', 'FirewallCrowdsecSetsMissing',
  'FirewallMetricsStale', 'FirewallStopFlushes', 'RouterUpnpEnabled', 'RouterPortMappings', 'PiGlobalIPv6', 'ExposureCheckStale', 'BrokerClientCertificateRefused',
  'CrlExpiresSoon', 'CrlSyncFailing', 'CrlSyncStale', 'MqttAclSyncFailing', 'MqttAclSyncStale', 'DeviceEnrollmentBurst', 'OtaCommandRefused']
export const SECURITY_ALERTS_QUERY = `ALERTS{alertstate="firing",alertname=~"${SECURITY_ALERTS.join('|')}"}`

// services, alerts: { value: Prometheus vector or null, error }
export function securityState(services, alerts, offline = false) {
  if (offline || services.error || alerts.error || !services.value?.length || !alerts.value) return { state: 'unknown', problems: [] }
  const problems = [
    ...services.value.filter(s => Number(s.value?.[1]) !== 1).map(s => String(s.metric?.name || '').replace('.service', '')),
    ...new Set(alerts.value.map(a => a.metric?.alertname).filter(Boolean)),
  ]
  return { state: problems.length ? 'bad' : 'ok', problems }
}
