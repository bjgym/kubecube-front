import { describe, expect, it } from 'vitest'
import { buildGitConfig, credentialMatchesRepo, gitRepoHost, gitRepoProtocol, gitRepos, sortGitCredentialsForRepo } from './helpers'
import type { IntegrationCredential } from './types'

function credential(
  id: number,
  type: IntegrationCredential['type'],
  host?: string,
  scope: IntegrationCredential['scope'] = 'platform',
  tenant?: string,
): IntegrationCredential {
  return {
    id,
    name: `cred-${id}`,
    scope,
    tenant,
    type,
    metadata: host ? { host } : undefined,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

describe('git repository protocol helpers', () => {
  it('detects HTTPS, HTTP, SSH and unknown protocols', () => {
    expect(gitRepoProtocol('https://git.example/team/repo.git')).toBe('https')
    expect(gitRepoProtocol(' http://git.example/team/repo.git ')).toBe('https')
    expect(gitRepoProtocol('ssh://git@git.example:2222/team/repo.git')).toBe('ssh')
    expect(gitRepoProtocol('git@git.example:team/repo.git')).toBe('ssh')
    expect(gitRepoProtocol('user@host:path')).toBe('ssh')
    expect(gitRepoProtocol('')).toBe('unknown')
    expect(gitRepoProtocol('   ')).toBe('unknown')
    expect(gitRepoProtocol(undefined)).toBe('unknown')
    expect(gitRepoProtocol('git://git.example/team/repo.git')).toBe('unknown')
    expect(gitRepoProtocol('/local/path/repo')).toBe('unknown')
  })

  it('extracts lowercase hostnames without ports for HTTPS, SSH and SCP URLs', () => {
    expect(gitRepoHost('https://Git.Example.COM:8443/team/repo.git')).toBe('git.example.com')
    expect(gitRepoHost('http://git.example/team/repo.git')).toBe('git.example')
    expect(gitRepoHost('ssh://git@Git.Example.com:2222/team/repo.git')).toBe('git.example.com')
    expect(gitRepoHost('git@Git.Example.com:team/repo.git')).toBe('git.example.com')
    expect(gitRepoHost('git.example.com')).toBe('git.example.com')
    expect(gitRepoHost('')).toBe('')
    expect(gitRepoHost(undefined)).toBe('')
  })

  it('matches credentials by protocol and sorts host-matched credentials first', () => {
    const list = [
      credential(1, 'git_ssh', 'git.example'),
      credential(2, 'git_https', 'other.example'),
      credential(3, 'git_https', 'GIT.Example:8443'),
      credential(4, 'git_https'),
      credential(5, 'git_ssh', 'other.example'),
      credential(6, 'container_registry', 'git.example'),
    ]
    expect(credentialMatchesRepo(list[1]!, 'https://git.example/team/repo.git')).toBe(true)
    expect(credentialMatchesRepo(list[0]!, 'https://git.example/team/repo.git')).toBe(false)
    expect(credentialMatchesRepo(list[0]!, 'git@git.example:team/repo.git')).toBe(true)
    expect(credentialMatchesRepo(list[1]!, '')).toBe(false)
    expect(sortGitCredentialsForRepo(list, 'https://git.example/team/repo.git').map((item) => item.id)).toEqual([3, 2, 4])
    expect(sortGitCredentialsForRepo(list, 'git@git.example:team/repo.git').map((item) => item.id)).toEqual([1, 5])
    expect(sortGitCredentialsForRepo(list, '')).toEqual([])
  })

  it('preserves integration credential ids and clears legacy secrets when both are present', () => {
    expect(gitRepos({ repo_url: 'https://git.example/a.git', auth_credential_id: 9 })).toEqual([
      {
        repo_url: 'https://git.example/a.git',
        branch: undefined,
        commit: undefined,
        auth_credential_id: 9,
        auth_secret_name: undefined,
        subdir: undefined,
      },
    ])
    expect(
      buildGitConfig(undefined, [
        {
          repo_url: 'https://git.example/a.git',
          branch: 'main',
          auth_credential_id: 9,
          auth_secret_name: 'legacy-secret',
        },
      ]),
    ).toEqual({
      repo_url: 'https://git.example/a.git',
      branch: 'main',
      auth_credential_id: 9,
    })
    expect(
      buildGitConfig(undefined, [{ repo_url: 'https://git.example/a.git', branch: 'main', auth_secret_name: 'legacy-secret' }]),
    ).toEqual({
      repo_url: 'https://git.example/a.git',
      branch: 'main',
      auth_secret_name: 'legacy-secret',
    })
  })
})
