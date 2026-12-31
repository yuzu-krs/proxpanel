#!/bin/sh
set -eu

data_dir=/var/lib/proxpanel
legacy_servers=/var/lib/proxpanel-legacy/servers
marker="$data_dir/.host-servers-migrated"

if [ ! -e "$marker" ]; then
    if [ -d "$legacy_servers" ]; then
        echo "Proxpanel: Copying legacy files into the shared server directory. Existing host files are retained."
        cp -an "$legacy_servers/." "$data_dir/servers/"
    fi
    touch "$marker"
fi

exec /usr/local/bin/proxpanel "$@"
