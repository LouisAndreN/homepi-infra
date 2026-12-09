# The laptop age key: passphrase at rest

`~/.config/sops/age/keys.txt` decrypts every SOPS secret of the repository and every backup archive. From
v1.90 it is kept as `keys.txt.age`, encrypted with a passphrase (age scrypt). `agekey` (scripts/lib.sh)
asks for the passphrase once per shell and keeps the key in `SOPS_AGE_KEY`; `awsenv`, `awsmgmt`,
`homepi-r0-fetch`, `homepi-key-drill` and `homepi-restore` call it.

Protects: the key at rest (stolen laptop, a copy of the WSL disk, Windows software reading files while no
shell is open). Does not protect: a program running as the same user during a session, which can read the
shell's environment (the same limit as an SSH agent). The paper key and the escrow USB are unchanged.

## Migration (once)

```bash
cd ~/.config/sops/age
age -p -o keys.txt.age keys.txt                      # choose the passphrase (typed twice)
cmp <(age -d keys.txt.age) keys.txt && echo "identical"   # type it again: must print identical
shred -u keys.txt && ls -l                           # only keys.txt.age remains
```

Then in a new shell: `. ~/homepi-infra/scripts/lib.sh && awsenv` asks for the passphrase once and works.

## Lost passphrase

The key itself is not lost: the paper key opens the backups, and SOPS files can be re-encrypted for a new
key from the Pi's own key or the paper key (docs/disaster-recovery.md). Never store the passphrase next to
the laptop.
