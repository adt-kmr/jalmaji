FROM postgres:19-alpine@sha256:6b82e2d3451fb17269ec8993e3aaad8e02f8d729c8c207a0a3cb83a3e938b6b8
RUN apk upgrade --no-cache && rm -f /usr/local/bin/gosu && apk add --no-cache openssl rclone && mkdir /backups && chown postgres:postgres /backups
COPY backup.sh restore.sh entrypoint.sh /usr/local/bin/
RUN chmod 755 /usr/local/bin/*.sh
USER postgres
ENTRYPOINT []
CMD ["entrypoint.sh"]
