// Biometric Platform Frontend Logic
let activeStream = null;
let currentModule = 'faceVerification'; // Default dashboard module

// Base64 helper for capturing canvas frame
function captureFrame(videoElementId) {
    const video = document.getElementById(videoElementId);
    if (!video || !video.srcObject) return null;
    
    const canvas = document.createElement('canvas');
    // Set canvas dimensions to match the current video stream
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    
    const ctx = canvas.getContext('2d');
    // Mirror standard webcam preview
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    
    return canvas.toDataURL('image/jpeg', 0.9);
}

// Camera Management
async function startCamera(videoElementId, fallbackElementId, captureButtonId) {
    stopCamera(); // Always clean up first
    
    const video = document.getElementById(videoElementId);
    const fallback = document.getElementById(fallbackElementId);
    const captureBtn = document.getElementById(captureButtonId);
    
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 640 },
                height: { ideal: 480 },
                facingMode: "user"
            }
        });
        activeStream = stream;
        video.srcObject = stream;
        if (fallback) fallback.style.display = 'none';
        if (captureBtn) captureBtn.disabled = false;
    } catch (err) {
        console.error("Camera access error:", err);
        if (fallback) {
            fallback.style.display = 'flex';
            fallback.innerHTML = `<span>Camera Error: ${err.message}. Please allow camera access.</span>`;
        }
        if (captureBtn) captureBtn.disabled = true;
    }
}

function stopCamera() {
    if (activeStream) {
        activeStream.getTracks().forEach(track => track.stop());
        activeStream = null;
    }
}

// File Download Helper
function triggerDownload(dataUrl, filename) {
    const cleanFilename = filename.trim().replace(/[^a-zA-Z0-9_\-]/g, ""); // sanitize
    if (!cleanFilename) {
        alert("Please enter a valid filename.");
        return;
    }
    
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = cleanFilename + ".jpg";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// Document Ready
document.addEventListener('DOMContentLoaded', () => {
    // Initial Session Check
    checkSession();
    
    // TAB NAVIGATION: Sign Up / Log In
    const tabSignUp = document.getElementById('tabSignUp');
    const tabLogIn = document.getElementById('tabLogIn');
    const signUpForm = document.getElementById('signUpForm');
    const logInForm = document.getElementById('logInForm');
    
    tabSignUp.addEventListener('click', () => {
        tabSignUp.classList.add('active');
        tabLogIn.classList.remove('active');
        signUpForm.classList.add('active');
        logInForm.classList.remove('active');
        // Stop login cameras (none) and start Register Camera
        startCamera('regVideo', 'regCameraFallback', 'btnCaptureReg');
    });
    
    tabLogIn.addEventListener('click', () => {
        tabLogIn.classList.add('active');
        tabSignUp.classList.remove('active');
        logInForm.classList.add('active');
        signUpForm.classList.remove('active');
        stopCamera(); // No camera needed on login credential entry
    });
    
    // Auto-start SignUp camera on initial load
    startCamera('regVideo', 'regCameraFallback', 'btnCaptureReg');
    
    document.getElementById('btnStartRegCam').addEventListener('click', () => {
        startCamera('regVideo', 'regCameraFallback', 'btnCaptureReg');
    });

    // SIGN UP SUBMIT
    const btnCaptureReg = document.getElementById('btnCaptureReg');
    const regStatus = document.getElementById('regStatus');
    
    btnCaptureReg.addEventListener('click', async () => {
        const username = document.getElementById('regUsername').value;
        const password = document.getElementById('regPassword').value;
        const confirmPassword = document.getElementById('regConfirmPassword').value;
        
        if (!username || !password || !confirmPassword) {
            showStatus(regStatus, "Please fill in all credential fields.", "error");
            return;
        }
        if (password !== confirmPassword) {
            showStatus(regStatus, "Passwords do not match.", "error");
            return;
        }
        
        const image = captureFrame('regVideo');
        if (!image) {
            showStatus(regStatus, "Could not capture frame. Restart camera.", "error");
            return;
        }
        
        showStatus(regStatus, "Registering account & processing face embedding... (Wait)", "loading");
        
        try {
            const res = await fetch('/api/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username,
                    password,
                    confirm_password: confirmPassword,
                    image
                })
            });
            const data = await res.json();
            if (data.success) {
                showStatus(regStatus, data.message, "success");
                // Clear fields
                document.getElementById('regUsername').value = "";
                document.getElementById('regPassword').value = "";
                document.getElementById('regConfirmPassword').value = "";
            } else {
                showStatus(regStatus, data.message, "error");
            }
        } catch (err) {
            showStatus(regStatus, "Network error. Failed to reach server.", "error");
        }
    });

    // LOGIN SUBMIT
    const btnSubmitLogin = document.getElementById('btnSubmitLogin');
    const loginStatus = document.getElementById('loginStatus');
    
    btnSubmitLogin.addEventListener('click', async () => {
        const username = document.getElementById('loginUsername').value;
        const password = document.getElementById('loginPassword').value;
        
        if (!username || !password) {
            showStatus(loginStatus, "Please enter username and password.", "error");
            return;
        }
        
        showStatus(loginStatus, "Authenticating...", "loading");
        
        try {
            const res = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });
            const data = await res.json();
            if (data.success) {
                showStatus(loginStatus, "Authenticated! Opening Dashboard...", "success");
                document.getElementById('loginUsername').value = "";
                document.getElementById('loginPassword').value = "";
                setTimeout(() => {
                    enterDashboard(data.username);
                }, 800);
            } else {
                showStatus(loginStatus, data.message, "error");
            }
        } catch (err) {
            showStatus(loginStatus, "Network error. Failed to login.", "error");
        }
    });

    // LOGOUT
    document.getElementById('logoutBtn').addEventListener('click', async () => {
        stopCamera();
        await fetch('/api/logout', { method: 'POST' });
        location.reload();
    });

    // SIDEBAR MODULE NAVIGATION
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            navItems.forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            
            // Switch views
            const moduleName = item.getAttribute('data-module');
            currentModule = moduleName;
            
            document.querySelectorAll('.module-view').forEach(view => view.classList.remove('active'));
            
            // Activate target view & camera
            if (moduleName === 'faceVerification') {
                document.getElementById('modFaceVerification').classList.add('active');
                startCamera('verifyVideo', 'verifyCameraFallback', 'btnVerifyCapture');
            } else if (moduleName === 'faceIdentification') {
                document.getElementById('modFaceIdentification').classList.add('active');
                startCamera('faceIdVideo', 'faceIdCameraFallback', 'btnFaceIdCapture');
            } else if (moduleName === 'bodyIdentification') {
                document.getElementById('modBodyIdentification').classList.add('active');
                startCamera('bodyIdVideo', 'bodyIdCameraFallback', 'btnBodyIdCapture');
            } else if (moduleName === 'imageResizing') {
                document.getElementById('modImageResizing').classList.add('active');
                startCamera('resizeVideo', 'resizeCameraFallback', 'btnResizeCapture');
            }
        });
    });

    // --- MODULE 1: FACE VERIFICATION ---
    document.getElementById('btnStartVerifyCam').addEventListener('click', () => {
        startCamera('verifyVideo', 'verifyCameraFallback', 'btnVerifyCapture');
    });
    
    const btnVerifyCapture = document.getElementById('btnVerifyCapture');
    const verifyResultDisplay = document.getElementById('verifyResultDisplay');
    
    btnVerifyCapture.addEventListener('click', async () => {
        const image = captureFrame('verifyVideo');
        if (!image) return;
        
        verifyResultDisplay.innerHTML = `<div class="result-placeholder">Analyzing biometric signatures...</div>`;
        
        try {
            const res = await fetch('/api/verify_face', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image })
            });
            const data = await res.json();
            
            if (data.success) {
                const statusClass = data.verified ? 'verified' : 'failed';
                const statusIcon = data.verified ? '✅' : '❌';
                const scoreText = data.similarity_score !== undefined ? `Similarity Score: <span>${data.similarity_score}</span>` : '';
                
                verifyResultDisplay.innerHTML = `
                    <div class="verify-box">
                        <div class="verify-badge">${statusIcon}</div>
                        <div class="verify-status ${statusClass}">${data.message}</div>
                        <div class="verify-score">User: <strong>${data.username}</strong></div>
                        ${scoreText ? `<div class="verify-score">${scoreText} (threshold: 0.45)</div>` : ''}
                    </div>
                `;
            } else {
                verifyResultDisplay.innerHTML = `
                    <div class="verify-box">
                        <div class="verify-badge">⚠️</div>
                        <div class="verify-status failed">Verification Error</div>
                        <div class="verify-score">${data.message}</div>
                    </div>
                `;
            }
        } catch (err) {
            verifyResultDisplay.innerHTML = `<div class="status-msg error">Server error during verification.</div>`;
        }
    });

    // --- MODULE 2: FACE IDENTIFICATION ---
    document.getElementById('btnStartFaceIdCam').addEventListener('click', () => {
        startCamera('faceIdVideo', 'faceIdCameraFallback', 'btnFaceIdCapture');
    });
    
    const btnFaceIdCapture = document.getElementById('btnFaceIdCapture');
    const faceIdResults = document.getElementById('faceIdResults');
    
    btnFaceIdCapture.addEventListener('click', async () => {
        const image = captureFrame('faceIdVideo');
        if (!image) return;
        
        faceIdResults.innerHTML = `<div class="result-placeholder">Detecting faces via YOLO...</div>`;
        
        try {
            const res = await fetch('/api/identify_faces', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image })
            });
            const data = await res.json();
            
            if (data.success) {
                if (data.count === 0) {
                    faceIdResults.innerHTML = `
                        <div class="count-badge">0 Faces Detected</div>
                        <div class="result-placeholder">No faces found in capture. Try adjustments.</div>
                    `;
                    return;
                }
                
                let html = `<div class="count-badge">${data.count} ${data.count === 1 ? 'Face' : 'Faces'} Detected</div>`;
                
                data.faces.forEach(face => {
                    html += `
                        <div class="face-result-item">
                            <img src="${face.image}" class="cropped-face-img" alt="Face crop">
                            <div class="download-controls">
                                <div class="filename-input-group">
                                    <input type="text" id="faceFilename_${face.id}" value="person_${face.id}" placeholder="Enter filename">
                                    <span>.jpg</span>
                                </div>
                                <button onclick="downloadFaceCrop('${face.id}', '${face.image}')" class="btn btn-primary btn-small">Download</button>
                            </div>
                        </div>
                    `;
                });
                faceIdResults.innerHTML = html;
            } else {
                faceIdResults.innerHTML = `<div class="status-msg error">${data.message}</div>`;
            }
        } catch (err) {
            faceIdResults.innerHTML = `<div class="status-msg error">Server error during detection.</div>`;
        }
    });

    // --- MODULE 3: BODY IDENTIFICATION ---
    document.getElementById('btnStartBodyIdCam').addEventListener('click', () => {
        startCamera('bodyIdVideo', 'bodyIdCameraFallback', 'btnBodyIdCapture');
    });
    
    const btnBodyIdCapture = document.getElementById('btnBodyIdCapture');
    const bodyIdResults = document.getElementById('bodyIdResults');
    
    btnBodyIdCapture.addEventListener('click', async () => {
        const image = captureFrame('bodyIdVideo');
        if (!image) return;
        
        bodyIdResults.innerHTML = `<div class="result-placeholder">Detecting persons via YOLO...</div>`;
        
        try {
            const res = await fetch('/api/identify_bodies', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image })
            });
            const data = await res.json();
            
            if (data.success) {
                bodyIdResults.innerHTML = `
                    <div class="count-badge">${data.count} ${data.count === 1 ? 'Person' : 'Persons'} Detected</div>
                    <div class="annotated-img-wrapper">
                        <img src="${data.image}" alt="Annotated scene">
                    </div>
                `;
            } else {
                bodyIdResults.innerHTML = `<div class="status-msg error">${data.message}</div>`;
            }
        } catch (err) {
            bodyIdResults.innerHTML = `<div class="status-msg error">Server error during scene analysis.</div>`;
        }
    });

    // --- MODULE 4: IMAGE RESIZING ---
    document.getElementById('btnStartResizeCam').addEventListener('click', () => {
        startCamera('resizeVideo', 'resizeCameraFallback', 'btnResizeCapture');
    });
    
    const btnResizeCapture = document.getElementById('btnResizeCapture');
    const resizeResults = document.getElementById('resizeResults');
    
    btnResizeCapture.addEventListener('click', async () => {
        const image = captureFrame('resizeVideo');
        if (!image) return;
        
        const wVal = parseInt(document.getElementById('resizeWidth').value);
        const hVal = parseInt(document.getElementById('resizeHeight').value);
        
        if (isNaN(wVal) || isNaN(hVal) || wVal <= 0 || hVal <= 0) {
            alert("Please enter valid width and height values.");
            return;
        }
        
        // Quality range check: Original aspect is 640x480
        // Recommended range: 50% (320x240) to 200% (1280x960)
        const minW = 640 * 0.5;
        const maxW = 640 * 2.0;
        const minH = 480 * 0.5;
        const maxH = 480 * 2.0;
        
        if (wVal < minW || wVal > maxW || hVal < minH || hVal > maxH) {
            const proceed = confirm(
                `Warning: The entered dimensions (${wVal}x${hVal}) are outside the recommended range.\n\n` +
                `Recommended dimensions based on 640x480 original:\n` +
                `Width: ${minW} to ${maxW} px\n` +
                `Height: ${minH} to ${maxH} px\n\n` +
                `Excessive enlargement may result in pixelation, blur, and quality loss. Extremely small dimensions may reduce visibility.\n\n` +
                `Do you want to proceed anyway?`
            );
            if (!proceed) return;
        }
        
        resizeResults.innerHTML = `<div class="result-placeholder">Resizing image...</div>`;
        
        try {
            const res = await fetch('/api/resize_image', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    image,
                    width: wVal,
                    height: hVal
                })
            });
            const data = await res.json();
            
            if (data.success) {
                resizeResults.innerHTML = `
                    <div class="resized-img-wrapper" style="width: min(${wVal}px, 100%);">
                        <img src="${data.image}" alt="Resized image">
                    </div>
                    <div style="width: 100%; display: flex; flex-direction: column; gap: 8px; margin-top: 10px;">
                        <div class="filename-input-group">
                            <input type="text" id="resizedFilename" value="resized_photo" placeholder="Enter custom filename">
                            <span>.jpg</span>
                        </div>
                        <button onclick="downloadResizedImage('${data.image}')" class="btn btn-primary">Download Resized Image</button>
                    </div>
                `;
            } else {
                resizeResults.innerHTML = `<div class="status-msg error">${data.message}</div>`;
            }
        } catch (err) {
            resizeResults.innerHTML = `<div class="status-msg error">Server error during resizing.</div>`;
        }
    });
});

// Global onclick trigger handlers (need to bind globally since HTML is dynamically set)
window.downloadFaceCrop = (id, imageBase64) => {
    const input = document.getElementById(`faceFilename_${id}`);
    const filename = input ? input.value : `person_${id}`;
    triggerDownload(imageBase64, filename);
};

window.downloadResizedImage = (imageBase64) => {
    const input = document.getElementById("resizedFilename");
    const filename = input ? input.value : "resized_photo";
    triggerDownload(imageBase64, filename);
};

// UI helpers
function showStatus(element, message, type) {
    element.className = "status-msg " + type;
    element.innerHTML = message;
}

function enterDashboard(username) {
    stopCamera(); // Stop sign up camera if active
    
    // UI state switch
    document.getElementById('authPanel').style.display = 'none';
    document.getElementById('dashboardPanel').style.display = 'grid';
    document.getElementById('userStatusHeader').style.display = 'flex';
    document.getElementById('activeUsername').innerText = username;
    document.getElementById('sidebarUsername').innerText = username;
    
    // Default module load (Face Verification)
    currentModule = 'faceVerification';
    document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
    document.querySelector('[data-module="faceVerification"]').classList.add('active');
    
    document.querySelectorAll('.module-view').forEach(view => view.classList.remove('active'));
    document.getElementById('modFaceVerification').classList.add('active');
    
    // Start verification camera
    startCamera('verifyVideo', 'verifyCameraFallback', 'btnVerifyCapture');
}

async function checkSession() {
    try {
        const res = await fetch('/api/check_session');
        const data = await res.json();
        if (data.logged_in) {
            enterDashboard(data.username);
        }
    } catch (err) {
        console.error("Session check failed", err);
    }
}
