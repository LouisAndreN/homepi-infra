# Shell helpers for the laptop. Load them with: . ~/homepi-infra/scripts/lib.sh

# The repository, fixed when this file is loaded: BASH_SOURCE may be relative (". scripts/lib.sh"),
# and release() leaves the shell in ~, where awsmgmt then could not find the SOPS files (2026-12-09)
HOMEPI_LIB_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

# B11: the repository venv (built from ansible/requirements.txt) comes first, never the system Ansible
if [ -x "$HOME/homepi-infra/.venv/bin/ansible-playbook" ]; then
  case ":$PATH:" in *":$HOME/homepi-infra/.venv/bin:"*) ;; *) export PATH="$HOME/homepi-infra/.venv/bin:$PATH" ;; esac
fi

# B11: run the HEAD commit in check mode on the Pi with the Pi's own runtime (unsigned, check mode only,
# nothing applied), and refuse a laptop whose ansible-core differs from the Pi's.
homepi_precheck() {
  local out rc lv pv
  # The helper is root-only (0750): test it with sudo, like every root-owned file on the Pi
  if ! ssh homepi 'sudo test -x /usr/local/sbin/homepi-precheck' < /dev/null; then
    if [ "${HOMEPI_PRECHECK_BOOTSTRAP:-}" = 1 ]; then echo "WARNING: homepi-precheck not installed yet (bootstrap release), Pi check skipped"; return 0; fi
    echo "STOPPED: /usr/local/sbin/homepi-precheck missing on the Pi"; return 1
  fi
  out=$(git -C ~/homepi-infra archive --format=tar HEAD | ssh homepi 'sudo /usr/local/sbin/homepi-precheck' 2>&1); rc=$?
  echo "$out"
  lv=$(ansible --version 2>/dev/null | head -n 1); pv=$(echo "$out" | sed -n 's/^precheck runtime: \(ansible \[core [^]]*\]\).*/\1/p')
  [ "$lv" = "$pv" ] || { echo "STOPPED: the laptop runs '$lv', the Pi runs '$pv'"; return 1; }
  { [ "$rc" -eq 0 ] && echo "$out" | grep -qE '^homepi +:.* unreachable=0 +failed=0 '; } || { echo "STOPPED: the Pi's own runtime rejects this commit, no tag created"; return 1; }
  echo "Pi precheck: OK ($pv)"
}

# Commit the given paths, then sign, verify and push a release tag to the Pi.
# Every step can be resumed: an existing commit with the same subject is reused,
# and an existing tag stops the function before anything is pushed.
# Usage: release "<commit subject>" "<commit body>" <tag> "<tag message>" <path>...
release() {
  local subject="$1" body="$2" tag="$3" tagmsg="$4" rc
  shift 4
  [ "$(hostname)" = "DESKTOP-581OMPC" ] || { echo "STOPPED: run this on the laptop"; return 1; }
  cd ~/homepi-infra || return 1
  if [ "$(git log -1 --format=%s)" != "$subject" ]; then
    { git add -- "$@" && ! git diff --cached --quiet; } || { echo "STOPPED: nothing staged for this commit"; cd ~; return 1; }
    git commit -q -m "$subject" -m "$body" || { echo "STOPPED: the commit failed (run release again)"; cd ~; return 1; }
  fi
  if git rev-parse -q --verify "refs/tags/$tag" > /dev/null; then echo "STOPPED: tag $tag already exists"; cd ~; return 1; fi
  homepi_precheck || { cd ~; return 1; }
  if git tag -s "$tag" -m "$tagmsg" && git tag -v "$tag" > /dev/null 2>&1 && echo "tag verified"; then
    # The push status, not the status of tail: a refused push used to return 0 here
    git push pi main "refs/tags/$tag" 2>&1 | tail -2; rc=${PIPESTATUS[0]}
  else
    rc=1
  fi
  cd ~
  return $rc
}

# The release of a reviewed branch: fast-forward main to it, sign and push the tag, apply it on the Pi.
# Checks before anything changes: main clean and equal to the published main, that main tagged and
# deployed, the branch at the reviewed commit, only the allowed paths changed, the tag new everywhere,
# CHANGELOG.md listing the tag. When the release fails before the tag reached the remote, main goes
# back to where it was: the commits stay on the remote branch, nothing is lost, and the next run
# starts from the same state (a failed v1.1.1 left main ahead and stopped the next block, 2026-11-25).
# Usage: ship <branch> <full commit sha> <tag> "<tag subject>" [<regex of allowed paths>]
deployed_tag() { ssh homepi 'sudo cat /var/lib/homepi-gitops/deployed' < /dev/null | awk '{print $1}'; }
ship() {
  local branch="$1" sha="$2" tag="$3" subj="$4" allow="${5:-}" repo="${HOMEPI_REPO:-$HOME/homepi-infra}" r="${HOMEPI_REMOTE:-github}"
  local base cur dep extra a
  [ "$(hostname)" = "DESKTOP-581OMPC" ] || { echo "STOPPED: run this on the laptop"; return 1; }
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "STOPPED: give the full commit sha of $branch"; return 1; }
  cd "$repo" || return 1
  [ "$(git branch --show-current)" = main ] || { echo "STOPPED: not on main"; return 1; }
  [ -z "$(git status --porcelain)" ] || { echo "STOPPED: working tree not clean"; return 1; }
  git fetch -q "$r" || { echo "STOPPED: fetch $r failed"; return 1; }
  base=$(git rev-parse "$r/main") || return 1
  [ "$(git rev-parse HEAD)" = "$base" ] || { echo "STOPPED: local main $(git rev-parse --short=7 HEAD) is not $r/main $(git rev-parse --short=7 "$base")"; return 1; }
  cur=$(git tag --points-at "$base" 'v*' | sort -V | tail -n 1)
  [ -n "$cur" ] || { echo "STOPPED: $r/main is not a release tag"; return 1; }
  [ "$(git rev-parse -q --verify "$r/$branch")" = "$sha" ] || { echo "STOPPED: $r/$branch is not ${sha:0:7}"; return 1; }
  git merge-base --is-ancestor "$base" "$sha" || { echo "STOPPED: $branch does not start from main"; return 1; }
  if [ -n "$allow" ]; then
    extra=$(git --no-pager diff --name-only "$base" "$sha" | grep -v -E "$allow")
    [ -z "$extra" ] || { echo "STOPPED: $branch changes paths outside the release scope: $extra"; return 1; }
  fi
  [ -z "$(git tag -l "$tag")" ] && [ -z "$(git ls-remote "$r" "refs/tags/$tag")" ] || { echo "STOPPED: $tag already exists"; return 1; }
  dep=$(deployed_tag); echo "deployed: $dep, main: $cur"
  [ "$dep" = "$cur" ] || { echo "STOPPED: production runs '$dep', not $cur"; return 1; }
  git --no-pager diff --stat "$base" "$sha"
  read -r -p "Fast-forward main to $branch and release $tag. Type MERGE: " a
  [ "$a" = MERGE ] || { echo "STOPPED: not confirmed"; return 1; }
  git merge -q --ff-only "$sha" || { echo "STOPPED: not a fast-forward"; return 1; }
  if ! diff -q <(scripts/changelog --next "$tag" "$subj") CHANGELOG.md > /dev/null; then
    echo "STOPPED: CHANGELOG.md does not list $tag with that subject"; git reset -q --hard "$base"; echo "     main back to ${base:0:7}"; return 1
  fi
  echo "ok   CHANGELOG.md lists $tag"
  if ! release "$(git log -1 --format=%s)" "" "$tag" "$subj"; then
    cd "$repo" || return 1
    # git push pi pushes to the Pi and to GitHub: undo only when both answer and neither has the tag
    local on_r on_pi
    if on_r=$(git ls-remote "$r" "refs/tags/$tag") && on_pi=$(git ls-remote pi "refs/tags/$tag") && [ -z "$on_r$on_pi" ]; then
      git tag -d "$tag" > /dev/null 2>&1
      git reset -q --hard "$base"; echo "STOPPED: release failed; main back to ${base:0:7}, $branch kept on $r"
    else
      echo "STOPPED: release failed and $tag may be on $r or pi: nothing undone, tell Claude"
    fi
    return 1
  fi
  cd "$repo" || return 1
  ssh homepi 'sudo systemctl start homepi-gitops@apply; echo "apply: $(systemctl show -p Result --value homepi-gitops@apply), deployed: $(sudo cat /var/lib/homepi-gitops/deployed | cut -c1-14)"' < /dev/null
}

# The laptop age key (also the SOPS key) is kept passphrase-encrypted at rest as keys.txt.age (v1.90):
# agekey decrypts it once per shell into SOPS_AGE_KEY, which sops reads, and age_identity prints it for
# `age -d -i <(age_identity)`. A plaintext keys.txt, before the migration, keeps working as before.
agekey() {
  local dir="$HOME/.config/sops/age"
  [ -n "${SOPS_AGE_KEY:-}" ] && return 0
  if [ -f "$dir/keys.txt.age" ]; then
    SOPS_AGE_KEY=$(age -d "$dir/keys.txt.age" | grep '^AGE-SECRET-KEY-')
    [ -n "$SOPS_AGE_KEY" ] || { unset SOPS_AGE_KEY; echo "STOPPED: cannot decrypt $dir/keys.txt.age"; return 1; }
    export SOPS_AGE_KEY
  elif [ ! -r "$dir/keys.txt" ]; then
    echo "STOPPED: no age key in $dir"; return 1
  fi
}
age_identity() {
  if [ -n "${SOPS_AGE_KEY:-}" ]; then printf '%s\n' "$SOPS_AGE_KEY"; else cat "$HOME/.config/sops/age/keys.txt"; fi
}

# Load the homepi AWS profile for Terraform. Opens a new SSO session when the current one expired,
# refuses the management account, and passes the account ID to Terraform without storing it in the repository.
awsenv() {
  local me mgmt root
  agekey || return 1
  # Credentials exported by an earlier awsenv/awsmgmt would override the profile: drop them first
  unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_CREDENTIAL_EXPIRATION
  export AWS_PROFILE=homepi-admin
  aws sts get-caller-identity > /dev/null 2>&1 || aws sso login --no-browser || return 1
  me=$(aws sts get-caller-identity --query Account --output text) || return 1
  mgmt=$(aws organizations describe-organization --query Organization.MasterAccountId --output text) || return 1
  [ "$me" != "$mgmt" ] || { echo "STOPPED: this profile points at the management account"; return 1; }
  export TF_VAR_homepi_account_id="$me"
  # heartbeat.tf needs the alert address: it stays in SOPS and reaches Terraform through the
  # environment only, never argv, never printed
  root=$HOMEPI_LIB_ROOT
  TF_VAR_alert_email=$(sops -d --extract '["alert_email"]' "$root/ansible/secrets/aws.sops.yaml") || { echo "STOPPED: could not decrypt alert_email from SOPS"; return 1; }
  [ -n "$TF_VAR_alert_email" ] || { echo "STOPPED: alert_email is empty in SOPS"; return 1; }
  export TF_VAR_alert_email
  # The backup-vault account ID (D3): optional, absent until the vault exists
  TF_VAR_backup_vault_account_id=$(sops -d --extract '["backup_vault_account_id"]' "$root/ansible/secrets/aws.sops.yaml" 2> /dev/null || true)
  export TF_VAR_backup_vault_account_id
  TF_VAR_log_archive_account_id=$(sops -d --extract '["log_archive_account_id"]' "$root/ansible/secrets/aws.sops.yaml" 2> /dev/null || true)
  export TF_VAR_log_archive_account_id
  # Hand Terraform the exact credentials the CLI just validated: its SDK refreshes the SSO token on its
  # own and failed with InvalidGrantException while the CLI cache still worked (2026-11-16)
  eval "$(aws configure export-credentials --format env)" || { echo "STOPPED: cannot export the session credentials"; return 1; }
  echo "AWS profile homepi-admin ready (workload account, region $(aws configure get region))"
}

# Management account session for the organization roots (terraform/aws/mgmt-bootstrap, org).
# The SSO profile homepi-mgmt must point at the management account; the root e-mail addresses of
# the member accounts stay in SOPS and reach Terraform through the environment only.
awsmgmt() {
  local me mgmt root
  agekey || return 1
  unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_CREDENTIAL_EXPIRATION
  export AWS_PROFILE=homepi-mgmt
  aws sts get-caller-identity > /dev/null 2>&1 || aws sso login --no-browser || return 1
  me=$(aws sts get-caller-identity --query Account --output text) || return 1
  mgmt=$(aws organizations describe-organization --query Organization.MasterAccountId --output text) || return 1
  [ "$me" = "$mgmt" ] || { echo "STOPPED: profile homepi-mgmt does not point at the management account"; return 1; }
  export TF_VAR_management_account_id="$me"
  root=$HOMEPI_LIB_ROOT
  TF_VAR_log_archive_email=$(sops -d --extract '["log_archive_email"]' "$root/ansible/secrets/aws.sops.yaml") || { echo "STOPPED: log_archive_email missing from SOPS"; return 1; }
  TF_VAR_backup_vault_email=$(sops -d --extract '["backup_vault_email"]' "$root/ansible/secrets/aws.sops.yaml") || { echo "STOPPED: backup_vault_email missing from SOPS"; return 1; }
  [ -n "$TF_VAR_log_archive_email" ] && [ -n "$TF_VAR_backup_vault_email" ] || { echo "STOPPED: an account e-mail is empty in SOPS"; return 1; }
  export TF_VAR_log_archive_email TF_VAR_backup_vault_email
  TF_VAR_alert_email=$(sops -d --extract '["alert_email"]' "$root/ansible/secrets/aws.sops.yaml") || { echo "STOPPED: alert_email missing from SOPS"; return 1; }
  export TF_VAR_alert_email
  # Member account IDs, looked up by name (empty until terraform/aws/org created them)
  TF_VAR_log_archive_account_id=$(aws organizations list-accounts --query "Accounts[?Name=='log-archive'].Id" --output text)
  TF_VAR_backup_vault_account_id=$(aws organizations list-accounts --query "Accounts[?Name=='backup-vault'].Id" --output text)
  TF_VAR_homepi_account_id=$(aws organizations list-accounts --query "Accounts[?Name=='homepi'].Id" --output text)
  export TF_VAR_log_archive_account_id TF_VAR_backup_vault_account_id TF_VAR_homepi_account_id
  # Public demo (ADR 0004): optional until the domain exists; the org root needs demo_email, the demo
  # root the domain and the account created by org
  TF_VAR_demo_email=$(sops -d --extract '["demo_email"]' "$root/ansible/secrets/aws.sops.yaml" 2> /dev/null || true)
  TF_VAR_parent_zone_name=$(sops -d --extract '["parent_zone_name"]' "$root/ansible/secrets/aws.sops.yaml" 2> /dev/null || true)
  TF_VAR_demo_account_id=$(aws organizations list-accounts --query "Accounts[?Name=='demo'].Id" --output text)
  export TF_VAR_demo_email TF_VAR_parent_zone_name TF_VAR_demo_account_id
  [ -n "$TF_VAR_demo_email" ] || echo "note: demo_email not in SOPS yet (needed by terraform/aws/org, docs/runbooks/demo.md)"
  # Hand Terraform the exact credentials the CLI just validated: its SDK refreshes the SSO token on its
  # own and failed with InvalidGrantException while the CLI cache still worked (2026-11-16)
  eval "$(aws configure export-credentials --format env)" || { echo "STOPPED: cannot export the session credentials"; return 1; }
  echo "AWS profile homepi-mgmt ready (management account, region $(aws configure get region))"
}

tfinit_mgmt() {
  [ -n "${TF_VAR_management_account_id:-}" ] || { echo "STOPPED: run awsmgmt first"; return 1; }
  terraform init -input=false -no-color -backend-config="bucket=homepi-tfstate-${TF_VAR_management_account_id}" "$@"
}

# Initialise a Terraform root on the shared S3 backend. The bucket name contains the account ID,
# so it is passed here instead of being written in the repository. Run awsenv first.
tfinit() {
  [ -n "${TF_VAR_homepi_account_id:-}" ] || { echo "STOPPED: run awsenv first"; return 1; }
  terraform init -input=false -no-color -backend-config="bucket=homepi-tfstate-${TF_VAR_homepi_account_id}" "$@"
}
