import os
import re
import base64
import bcrypt
import cv2
import numpy as np
from dotenv import load_dotenv
from flask import Flask, request, jsonify, session, send_from_directory
from sqlalchemy.orm import Session

# Import custom database and face processing modules
from database import init_db, engine, SessionLocal, User
import face_processing

# Load environment variables
load_dotenv()

app = Flask(__name__, static_folder="static")
app.secret_key = os.getenv("SECRET_KEY", "face_verification_secret_session_key_2026")

# Initialize database tables
init_db()

# Warm up face and body models on startup
try:
    print("Pre-loading YOLO and ArcFace models...")
    face_processing.load_models()
    print("Models pre-loaded successfully!")
except Exception as e:
    print("Warning: Model pre-loading failed. They will load on first request.", e)


# Helper functions for base64 conversions
def base64_to_cv2(b64_string):
    try:
        if "," in b64_string:
            b64_string = b64_string.split(",")[1]
        img_data = base64.b64decode(b64_string)
        nparr = np.frombuffer(img_data, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        return img
    except Exception as e:
        print("Error decoding base64 image:", e)
        return None

def cv2_to_base64(img):
    try:
        _, buffer = cv2.imencode('.jpg', img)
        b64_string = base64.b64encode(buffer).decode('utf-8')
        return "data:image/jpeg;base64," + b64_string
    except Exception as e:
        print("Error encoding image to base64:", e)
        return None


# Routes for frontend SPA static serving
@app.route("/")
def serve_index():
    return send_from_directory(app.static_folder, "index.html")

@app.route("/<path:path>")
def serve_static(path):
    return send_from_directory(app.static_folder, path)


# --- Authentication APIs ---

@app.route("/api/register", methods=["POST"])
def register():
    data = request.json
    if not data:
        return jsonify({"success": False, "message": "Missing request body."}), 400
        
    username = data.get("username", "").strip()
    password = data.get("password", "")
    confirm_password = data.get("confirm_password", "")
    image_b64 = data.get("image", "")
    
    # Validations
    if not username or not password or not image_b64:
        return jsonify({"success": False, "message": "All fields and face capture are required."}), 400
        
    if password != confirm_password:
        return jsonify({"success": False, "message": "Passwords do not match."}), 400
        
    # Check username length/characters
    if len(username) < 3:
        return jsonify({"success": False, "message": "Username must be at least 3 characters long."}), 400
        
    # Convert image
    img = base64_to_cv2(image_b64)
    if img is None:
        return jsonify({"success": False, "message": "Invalid image data."}), 400
        
    # Face detection check
    try:
        faces = face_processing.detect_faces(img)
    except Exception as e:
        return jsonify({"success": False, "message": f"Error running face detection: {str(e)}"}), 500
        
    face_count = len(faces)
    if face_count == 0:
        return jsonify({"success": False, "message": "No face detected. Please try again."}), 400
    elif face_count > 1:
        return jsonify({"success": False, "message": f"Multiple faces detected ({face_count}). Registration requires exactly one face."}), 400
        
    # Single face detected -> align, crop, embed
    try:
        aligned_face = face_processing.align_crop_face(img, faces[0])
        if aligned_face is None:
            return jsonify({"success": False, "message": "Face alignment failed. Please position your face clearly in the camera."}), 400
            
        embedding = face_processing.get_arcface_embedding(aligned_face)
        if embedding is None:
            return jsonify({"success": False, "message": "Failed to generate face embedding."}), 400
    except Exception as e:
        return jsonify({"success": False, "message": f"Error processing face biometrics: {str(e)}"}), 500
        
    # Hash password using bcrypt
    password_bytes = password.encode('utf-8')
    salt = bcrypt.gensalt()
    password_hash = bcrypt.hashpw(password_bytes, salt).decode('utf-8')
    
    # Save to PostgreSQL database
    db = SessionLocal()
    try:
        # Check if user already exists
        existing_user = db.query(User).filter(User.username == username).first()
        if existing_user:
            return jsonify({"success": False, "message": "Username is already taken."}), 400
            
        new_user = User(
            username=username,
            password_hash=password_hash,
            face_embedding=embedding
        )
        db.add(new_user)
        db.commit()
        return jsonify({"success": True, "message": "Registration successful! You can now log in."}), 201
    except Exception as e:
        db.rollback()
        print("Registration save error:", e)
        return jsonify({"success": False, "message": f"Database save error: {str(e)}"}), 500
    finally:
        db.close()

@app.route("/api/login", methods=["POST"])
def login():
    data = request.json
    if not data:
        return jsonify({"success": False, "message": "Missing request body."}), 400
        
    username = data.get("username", "").strip()
    password = data.get("password", "")
    
    if not username or not password:
        return jsonify({"success": False, "message": "Username and password are required."}), 400
        
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.username == username).first()
        if not user:
            return jsonify({"success": False, "message": "Invalid username or password."}), 401
            
        # Verify bcrypt hash
        if bcrypt.checkpw(password.encode('utf-8'), user.password_hash.encode('utf-8')):
            # Store in session
            session["user_id"] = user.user_id
            session["username"] = user.username
            return jsonify({"success": True, "message": f"Welcome back, {user.username}!", "username": user.username})
        else:
            return jsonify({"success": False, "message": "Invalid username or password."}), 401
    except Exception as e:
        print("Login database error:", e)
        return jsonify({"success": False, "message": f"Server error: {str(e)}"}), 500
    finally:
        db.close()

@app.route("/api/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"success": True, "message": "Logged out successfully."})

@app.route("/api/check_session", methods=["GET"])
def check_session():
    if "user_id" in session:
        return jsonify({"logged_in": True, "username": session["username"]})
    return jsonify({"logged_in": False})


# --- Dashboard Computer Vision Module APIs ---

@app.route("/api/verify_face", methods=["POST"])
def verify_face():
    # Ensure user is authenticated
    if "user_id" not in session:
        return jsonify({"success": False, "message": "Unauthorized. Please log in first."}), 401
        
    data = request.json
    if not data or "image" not in data:
        return jsonify({"success": False, "message": "Missing image data."}), 400
        
    image_b64 = data["image"]
    img = base64_to_cv2(image_b64)
    if img is None:
        return jsonify({"success": False, "message": "Invalid image data."}), 400
        
    # Face detection
    try:
        faces = face_processing.detect_faces(img)
    except Exception as e:
        return jsonify({"success": False, "message": f"Face detection error: {str(e)}"}), 500
        
    face_count = len(faces)
    if face_count == 0:
        return jsonify({"success": False, "message": "No face detected. Please try again."}), 400
    elif face_count > 1:
        return jsonify({"success": False, "message": "Multiple faces detected. Verification requires exactly one face."}), 400
        
    # Retrieve registered embedding from database
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.user_id == session["user_id"]).first()
        if not user or user.face_embedding is None:
            return jsonify({"success": False, "message": "User face template not found in database."}), 404
            
        registered_embedding = user.face_embedding
    except Exception as e:
        return jsonify({"success": False, "message": f"Database error: {str(e)}"}), 500
    finally:
        db.close()
        
    # Process capture embedding
    try:
        aligned_face = face_processing.align_crop_face(img, faces[0])
        if aligned_face is None:
            return jsonify({"success": False, "message": "Face alignment failed."}), 400
            
        capture_embedding = face_processing.get_arcface_embedding(aligned_face)
        if capture_embedding is None:
            return jsonify({"success": False, "message": "Embedding extraction failed."}), 400
    except Exception as e:
        return jsonify({"success": False, "message": f"Biometric processing error: {str(e)}"}), 500
        
    # Compare embeddings using cosine similarity
    similarity = face_processing.cosine_similarity(registered_embedding, capture_embedding)
    
    # Set threshold (0.45 is standard for w600k_r50 ONNX with normalized vectors)
    threshold = 0.45
    verified = similarity >= threshold
    
    if verified:
        return jsonify({
            "success": True,
            "verified": True,
            "message": "Face Verified Successfully",
            "username": session["username"],
            "similarity_score": round(similarity, 4)
        })
    else:
        return jsonify({
            "success": True,
            "verified": False,
            "message": "Face Verification Failed",
            "username": session["username"],
            "similarity_score": round(similarity, 4)
        })

@app.route("/api/identify_faces", methods=["POST"])
def identify_faces():
    if "user_id" not in session:
        return jsonify({"success": False, "message": "Unauthorized."}), 401
        
    data = request.json
    if not data or "image" not in data:
        return jsonify({"success": False, "message": "Missing image data."}), 400
        
    image_b64 = data["image"]
    img = base64_to_cv2(image_b64)
    if img is None:
        return jsonify({"success": False, "message": "Invalid image data."}), 400
        
    try:
        faces = face_processing.detect_faces(img)
    except Exception as e:
        return jsonify({"success": False, "message": f"Detection error: {str(e)}"}), 500
        
    cropped_faces_b64 = []
    h, w = img.shape[:2]
    
    for i, face in enumerate(faces):
        box = face['box']
        x1, y1, x2, y2 = map(int, box)
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w, x2), min(h, y2)
        
        cropped = img[y1:y2, x1:x2]
        if cropped.size > 0:
            b64 = cv2_to_base64(cropped)
            if b64:
                cropped_faces_b64.append({
                    "id": i + 1,
                    "image": b64
                })
                
    return jsonify({
        "success": True,
        "count": len(faces),
        "faces": cropped_faces_b64
    })

@app.route("/api/identify_bodies", methods=["POST"])
def identify_bodies():
    if "user_id" not in session:
        return jsonify({"success": False, "message": "Unauthorized."}), 401
        
    data = request.json
    if not data or "image" not in data:
        return jsonify({"success": False, "message": "Missing image data."}), 400
        
    image_b64 = data["image"]
    img = base64_to_cv2(image_b64)
    if img is None:
        return jsonify({"success": False, "message": "Invalid image data."}), 400
        
    try:
        bodies = face_processing.detect_bodies(img)
    except Exception as e:
        return jsonify({"success": False, "message": f"Detection error: {str(e)}"}), 500
        
    # Draw bounding boxes on the image copy
    annotated_img = img.copy()
    for i, body in enumerate(bodies):
        x1, y1, x2, y2, conf = body
        x1, y1, x2, y2 = int(x1), int(y1), int(x2), int(y2)
        
        # Premium violet/cyan bounding box
        cv2.rectangle(annotated_img, (x1, y1), (x2, y2), (255, 0, 128), 2)
        
        # Bounding box label
        label = f"Person {i+1} ({round(conf * 100, 1)}%)"
        cv2.putText(annotated_img, label, (x1, max(y1 - 10, 20)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1, cv2.LINE_AA)
                    
    b64_annotated = cv2_to_base64(annotated_img)
    
    return jsonify({
        "success": True,
        "count": len(bodies),
        "image": b64_annotated
    })

@app.route("/api/resize_image", methods=["POST"])
def resize_image():
    if "user_id" not in session:
        return jsonify({"success": False, "message": "Unauthorized."}), 401
        
    data = request.json
    if not data or "image" not in data or "width" not in data or "height" not in data:
        return jsonify({"success": False, "message": "Missing image or dimensions."}), 400
        
    image_b64 = data["image"]
    try:
        target_width = int(data["width"])
        target_height = int(data["height"])
    except ValueError:
        return jsonify({"success": False, "message": "Width and height must be integers."}), 400
        
    img = base64_to_cv2(image_b64)
    if img is None:
        return jsonify({"success": False, "message": "Invalid image data."}), 400
        
    # Validate dimensions
    if target_width <= 0 or target_height <= 0:
        return jsonify({"success": False, "message": "Width and height must be positive integers."}), 400
        
    if target_width > 4000 or target_height > 4000:
        return jsonify({"success": False, "message": "Dimensions are too large (max 4000x4000)."}), 400
        
    # Resize using OpenCV (using CUBIC interpolation for quality)
    resized_img = cv2.resize(img, (target_width, target_height), interpolation=cv2.INTER_CUBIC)
    b64_resized = cv2_to_base64(resized_img)
    
    # Calculate scale changes for information response
    orig_h, orig_w = img.shape[:2]
    
    return jsonify({
        "success": True,
        "original_width": orig_w,
        "original_height": orig_h,
        "resized_width": target_width,
        "resized_height": target_height,
        "image": b64_resized
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001, debug=True)
