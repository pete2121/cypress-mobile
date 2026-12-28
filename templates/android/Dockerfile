FROM node:22-bookworm
ARG ACCEPT_ANDROID_LICENSES=0
ARG CMDLINE_TOOLS_REV=11076708
ARG APPIUM_VERSION=2.19.0
ARG UIAUTOMATOR2_VERSION=4.2.9
ARG BUILD_TOOLS_VERSION=34.0.0

SHELL ["/bin/bash", "-o", "pipefail", "-c"]
RUN test "${ACCEPT_ANDROID_LICENSES}" = 1 || (echo "Review https://developer.android.com/studio/terms and explicitly accept SDK licenses." >&2; exit 1)
ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    ANDROID_AVD_HOME=/opt/android-avd \
    JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    APPIUM_HOME=/opt/appium \
    DISPLAY=:99 \
    QT_X11_NO_MITSHM=1
ENV PATH="/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:/opt/android-sdk/emulator:${PATH}"
RUN apt-get update && apt-get install -y --no-install-recommends \
    openjdk-17-jdk-headless curl unzip zip python3 ca-certificates xvfb x11vnc novnc websockify \
    libgl1 libgl1-mesa-dri libegl1 libglu1-mesa libpulse0 libnss3 libx11-xcb1 libxcb-cursor0 \
    libxcb-xinerama0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-render-util0 \
    libxcb-xkb1 libxkbcommon-x11-0 libfontconfig1 libdbus-1-3 libasound2 libxrender1 \
    libxcomposite1 libxi6 libxtst6 libdrm2 libgbm1 mesa-vulkan-drivers fonts-dejavu-core \
    x11-utils procps && rm -rf /var/lib/apt/lists/*
RUN mkdir -p "${ANDROID_HOME}/cmdline-tools/latest" "${ANDROID_AVD_HOME}" "${APPIUM_HOME}" /opt/cypress-mobile && \
    curl -fL --retry 3 "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_REV}_latest.zip" -o /tmp/tools.zip && \
    unzip -q /tmp/tools.zip -d /tmp/sdk && \
    mv /tmp/sdk/cmdline-tools/* "${ANDROID_HOME}/cmdline-tools/latest/" && rm -rf /tmp/sdk /tmp/tools.zip
# Disable pipefail only for yes | sdkmanager: yes gets SIGPIPE when sdkmanager exits.
RUN set +o pipefail; yes | sdkmanager --sdk_root="${ANDROID_HOME}" --licenses && \
    sdkmanager --sdk_root="${ANDROID_HOME}" "platform-tools" "emulator" "platforms;android-34" \
      "build-tools;${BUILD_TOOLS_VERSION}" "system-images;android-34;google_apis;x86_64"
COPY profile.ini /opt/cypress-mobile/profile.ini
RUN echo no | avdmanager create avd --name samsung-s24 --package "system-images;android-34;google_apis;x86_64" --device "pixel_6" --force && \
    python3 -c 'from pathlib import Path; p=Path("/opt/android-avd/samsung-s24.avd/config.ini"); overrides=Path("/opt/cypress-mobile/profile.ini").read_text().splitlines(); keys={s.split("=",1)[0].strip() for s in overrides if "=" in s}; original=[s for s in p.read_text().splitlines() if s.split("=",1)[0].strip() not in keys]; p.write_text("\n".join(original+overrides)+"\n")'
RUN npm install --global "appium@${APPIUM_VERSION}" && \
    appium driver install --source=npm "appium-uiautomator2-driver@${UIAUTOMATOR2_VERSION}" && \
    appium driver list --installed
COPY demo /tmp/demo
RUN bash /tmp/demo/build.sh "${ANDROID_HOME}" "${BUILD_TOOLS_VERSION}" /opt/cypress-mobile/demo.apk && rm -rf /tmp/demo
COPY entrypoint.sh healthcheck.sh /opt/cypress-mobile/
RUN chmod +x /opt/cypress-mobile/entrypoint.sh /opt/cypress-mobile/healthcheck.sh
EXPOSE 4723 6080
HEALTHCHECK --interval=10s --timeout=10s --start-period=90s --retries=48 CMD ["/opt/cypress-mobile/healthcheck.sh"]
ENTRYPOINT ["/opt/cypress-mobile/entrypoint.sh"]
