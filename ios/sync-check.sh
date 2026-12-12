#!/bin/bash
# Copy sources to the Mac and typecheck there.
cd "$(dirname "$0")" && ssh intel-mac 'rm -rf ~/ar-check && mkdir ~/ar-check' && scp -qr AssistantRemote typecheck.sh intel-mac:ar-check/ && ssh intel-mac 'cd ar-check && ./typecheck.sh'
